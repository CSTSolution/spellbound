/**
 * Global daily budget (UTC day) for provider spend.
 *
 * Flow per call: `reserve` the worst-case cost before the model call, then
 * `settle` with the real usage afterwards. Reservation is synchronous, so JS
 * single-threading rules out a race between two requests.
 *
 * The day's spend is persisted through a `BudgetStore` after every settle and
 * every day reset, so a restart does not reset it (SNAP-9.13). On start:
 *  - nothing stored (`null`)               -> zero spend;
 *  - stored day is not today (UTC)         -> zero spend;
 *  - cannot read, parse or validate        -> fail closed (day fully spent).
 * Reservations are not persisted.
 *
 * Refs: SNAP-9.9, SNAP-9.10, SNAP-9.13; design section 3.7.
 */

import type { Logger } from '../log.js';
import { MAX_INPUT_TOKENS_EST, MAX_TOKENS } from './scope.js';

/** May throw. The tracker catches everything the store throws. */
export interface BudgetStore {
  load(): string | null;
  save(text: string): void;
}

export type Usage = { input: number; output: number };

export type Ticket = { readonly id: number; readonly reservedUsd: number };

export type BudgetOptions = {
  dailyUsd: number;
  priceInPerMTok: number;
  priceOutPerMTok: number;
  store: BudgetStore;
  logger?: Logger;
};

export type ReserveResult = { ok: true; ticket: Ticket } | { ok: false };

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** UTC calendar day, "YYYY-MM-DD". */
export function utcDay(now: number): string {
  return Number.isFinite(now) ? new Date(now).toISOString().slice(0, 10) : '1970-01-01';
}

export class BudgetTracker {
  private readonly opts: BudgetOptions;
  private day: string;
  private spent: number;
  /** Open reservations of the current day, by ticket id. */
  private readonly pending = new Map<number, number>();
  private nextId = 1;
  private saveFailing = false;

  constructor(opts: BudgetOptions, now: number) {
    this.opts = opts;
    this.day = utcDay(now);
    this.spent = this.loadSpent();
  }

  /** UTC day the tracker is currently counting. */
  get currentDay(): string {
    return this.day;
  }

  /** Money already spent today (USD). */
  get spentUsd(): number {
    return this.spent;
  }

  /** Money held by open reservations (USD). */
  get reservedUsd(): number {
    let total = 0;
    for (const amount of this.pending.values()) total += amount;
    return total;
  }

  /** Cost of one call if it uses the maximum estimated input and the full output allowance. */
  worstCaseUsd(): number {
    return (
      (MAX_INPUT_TOKENS_EST * this.opts.priceInPerMTok + MAX_TOKENS * this.opts.priceOutPerMTok) / 1_000_000
    );
  }

  reserve(now: number): ReserveResult {
    this.rollDay(now);
    const worst = this.worstCaseUsd();
    if (!(this.spent + this.reservedUsd + worst <= this.opts.dailyUsd)) return { ok: false };
    const ticket: Ticket = { id: this.nextId, reservedUsd: worst };
    this.nextId += 1;
    this.pending.set(ticket.id, worst);
    return { ok: true, ticket };
  }

  /**
   * Replace the reservation with the real cost and return that cost.
   * Without usage (the provider call threw), the reservation is the cost.
   * A ticket from a previous day (or one already settled) returns its cost
   * but adds nothing to today's total.
   */
  settle(ticket: Ticket, usage?: Usage): number {
    const cost = this.costOf(ticket, usage);
    if (this.pending.delete(ticket.id)) {
      this.spent += cost;
      this.persist();
    }
    return cost;
  }

  /**
   * Drop the reservation without adding any spend (the provider proved it did
   * not bill the call, design 3.7 refund rule). Returns 0. No-op for a ticket
   * that is already settled or from an earlier day.
   */
  release(ticket: Ticket): number {
    this.pending.delete(ticket.id);
    return 0;
  }

  private costOf(ticket: Ticket, usage: Usage | undefined): number {
    if (
      usage === undefined ||
      !Number.isFinite(usage.input) ||
      !Number.isFinite(usage.output) ||
      usage.input < 0 ||
      usage.output < 0
    ) {
      return ticket.reservedUsd;
    }
    return (usage.input * this.opts.priceInPerMTok + usage.output * this.opts.priceOutPerMTok) / 1_000_000;
  }

  /** Move to a later UTC day: reset spend and drop old reservations. Never moves back. */
  private rollDay(now: number): void {
    const today = utcDay(now);
    if (today <= this.day) return;
    this.day = today;
    this.spent = 0;
    this.pending.clear();
    this.persist();
  }

  private loadSpent(): number {
    const failClosed = this.opts.dailyUsd;
    let text: string | null;
    try {
      text = this.opts.store.load();
    } catch {
      this.opts.logger?.error('budget_load_failed', { reason: 'read_error' });
      return failClosed;
    }
    if (text === null) return 0;

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      this.opts.logger?.error('budget_load_failed', { reason: 'not_json' });
      return failClosed;
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      this.opts.logger?.error('budget_load_failed', { reason: 'bad_shape' });
      return failClosed;
    }
    const record = parsed as Record<string, unknown>;
    const day = record['day'];
    const spentUsd = record['spentUsd'];
    if (
      typeof day !== 'string' ||
      !DAY_RE.test(day) ||
      typeof spentUsd !== 'number' ||
      !Number.isFinite(spentUsd) ||
      spentUsd < 0
    ) {
      this.opts.logger?.error('budget_load_failed', { reason: 'bad_values' });
      return failClosed;
    }
    return day === this.day ? spentUsd : 0;
  }

  private persist(): void {
    try {
      this.opts.store.save(JSON.stringify({ day: this.day, spentUsd: this.spent }));
      this.saveFailing = false;
    } catch {
      // In-memory total stays authoritative. Log once per failing streak.
      if (!this.saveFailing) this.opts.logger?.error('budget_save_failed', {});
      this.saveFailing = true;
    }
  }
}
