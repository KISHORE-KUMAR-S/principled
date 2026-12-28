import heldOut from "./held-out.json" with { type: "json" };
import learned from "./learned.json" with { type: "json" };
import type { Principle } from "../src/principles.ts";

/**
 * Labelled samples. `principles` lists every answer that counts as right; an empty list means clean code.
 * Rules are improved from the `tune` samples below only. `held-out.json` is for scoring: Claude wrote it without
 * seeing the rules. Once a rule is changed because of a case in it, move the file's samples to `tune` and write new ones.
 */
const ng = "import { Component, Injectable, inject } from '@angular/core';\n";
export interface Sample {
  split: "tune" | "held-out";
  id: string;
  principles: Principle[];
  files: Record<string, string>;
}

type Args = [
  id: string,
  principles: Principle[],
  files: string | Record<string, string>,
];

const s = (
  split: Sample["split"],
  ...[id, principles, files]: Args
): Sample => ({
  split,
  id,
  principles,
  files: typeof files === "string" ? { "src/a.ts": files } : files,
});
const tune = (...args: Args) => s("tune", ...args);
const held = (...args: Args) => s("tune", ...args);

export const samples: Sample[] = [
  // ---------------------------------------------------------------- tune: problems
  tune(
    "monthly-report",
    ["srp"],
    `import fs from 'node:fs';
import nodemailer from 'nodemailer';
export class MonthlyReport {
  constructor(private readonly rows: { name: string; amount: number }[]) {}
  total() { return this.rows.reduce((sum, r) => sum + r.amount, 0); }
  toHtml() { return '<table>' + this.rows.map((r) => \`<tr><td>\${r.name}</td><td>\${r.amount}</td></tr>\`).join('') + '</table>' + this.total(); }
  save(path: string) { fs.writeFileSync(path, this.toHtml()); }
  async email(to: string) {
    const transport = nodemailer.createTransport({ host: 'smtp.local', port: 25 });
    await transport.sendMail({ to, subject: 'Report', html: this.toHtml() });
  }
}`,
  ),
  tune(
    "shape-area",
    ["ocp", "polymorphism"],
    `type Shape = { type: string; r?: number; w?: number; h?: number };
export function area(shape: Shape): number {
  if (shape.type === 'circle') {
    return Math.PI * shape.r! ** 2;
  } else if (shape.type === 'square') {
    return shape.w! ** 2;
  } else if (shape.type === 'rectangle') {
    return shape.w! * shape.h!;
  } else if (shape.type === 'triangle') {
    return (shape.w! * shape.h!) / 2;
  }
  throw new Error('Unknown shape');
}`,
  ),
  tune(
    "order-status",
    ["ocp", "polymorphism"],
    `export type Status = 'draft' | 'paid' | 'shipped' | 'returned';
export function label(s: Status) { switch (s) { case 'draft': return 'Draft'; case 'paid': return 'Paid'; case 'shipped': return 'On its way'; case 'returned': return 'Returned'; } }
export function colour(s: Status) { switch (s) { case 'draft': return 'grey'; case 'paid': return 'green'; case 'shipped': return 'blue'; case 'returned': return 'red'; } }
export function canCancel(s: Status) { switch (s) { case 'draft': return true; case 'paid': return true; case 'shipped': return false; case 'returned': return false; } }
export function nextStep(s: Status) { switch (s) { case 'draft': return 'Pay'; case 'paid': return 'Ship'; case 'shipped': return 'Wait'; case 'returned': return 'Refund'; } }`,
  ),
  tune(
    "read-only-file",
    ["lsp"],
    `export class TextFile {
  protected text = '';
  read() { return this.text; }
  write(text: string) { this.text = text; }
}
export class LockedFile extends TextFile {
  override write(text: string): void { throw new Error('This file is locked'); }
}`,
  ),
  tune(
    "silent-cache",
    ["lsp"],
    `export class Cache {
  readonly #values = new Map<string, unknown>();
  set(key: string, value: unknown) { this.#values.set(key, value); }
  get(key: string) { return this.#values.get(key); }
}
export class FrozenCache extends Cache {
  override set(key: string, value: unknown) { return; }
}
export function remember(cache: Cache, key: string) { cache.set(key, Date.now()); return cache.get(key) as number; }`,
  ),
  tune(
    "worker-contract",
    ["isp", "lsp"],
    `export interface Worker { work(): void; eat(): void; sleep(): void; takeHoliday(days: number): void; }
export class Employee implements Worker {
  #log: string[] = [];
  work() { this.#log.push('work'); }
  eat() { this.#log.push('eat'); }
  sleep() { this.#log.push('sleep'); }
  takeHoliday(days: number) { this.#log.push('holiday ' + days); }
}
export class Robot implements Worker {
  #cycles = 0;
  work() { this.#cycles++; }
  eat() { throw new Error('Robots do not eat'); }
  sleep() { throw new Error('Robots do not sleep'); }
  takeHoliday() { throw new Error('Robots take no holidays'); }
}`,
  ),
  tune("order-repository", ["dip"], {
    "src/order.repository.ts": `import { Pool } from 'pg';
export class OrderRepository {
  readonly #pool = new Pool();
  async find(id: string) { return (await this.#pool.query('select * from orders where id = $1', [id])).rows[0]; }
}`,
    "src/order.service.ts": `import { OrderRepository } from './order.repository';
export class OrderService {
  private readonly orders = new OrderRepository();
  async total(id: string) { const order = await this.orders.find(id); return order.price * order.quantity; }
}`,
  }),
  tune(
    "signup-mailer",
    ["dip"],
    `import net from 'node:net';
class SmtpMailer {
  constructor(private readonly host: string) {}
  send(to: string, text: string) { const socket = net.connect(25, this.host); socket.end(\`TO \${to}\\n\${text}\`); }
}
export class SignupFlow {
  private readonly mailer: SmtpMailer;
  constructor() { this.mailer = new SmtpMailer('smtp.local'); }
  complete(email: string) { this.mailer.send(email, 'Welcome'); }
}`,
  ),
  tune(
    "session-state",
    ["encapsulation"],
    `${ng}import { BehaviorSubject } from 'rxjs';
@Injectable({ providedIn: 'root' })
export class SessionState {
  readonly user$ = new BehaviorSubject<string | null>(null);
  signIn(name: string) { this.user$.next(name); }
  signOut() { this.user$.next(null); }
}`,
  ),
  tune(
    "bank-account",
    ["encapsulation"],
    `export class BankAccount {
  balance = 0;
  deposit(amount: number) { if (amount <= 0) throw new Error('Invalid amount'); this.balance += amount; }
  withdraw(amount: number) { if (amount > this.balance) throw new Error('Insufficient funds'); this.balance -= amount; }
}`,
  ),
  tune(
    "playlist",
    ["encapsulation"],
    `export class Playlist {
  private readonly songs: string[] = [];
  add(song: string) { if (this.songs.includes(song)) throw new Error('Already added'); this.songs.push(song); }
  getSongs() { return this.songs; }
}`,
  ),
  tune("profile-card", ["abstraction", "srp", "dip"], {
    "src/profile-card.tsx": `import { useEffect, useState } from 'react';
export function ProfileCard({ id }: { id: string }) {
  const [user, setUser] = useState<{ name: string } | null>(null);
  useEffect(() => { fetch('/api/users/' + id).then((r) => r.json()).then(setUser); }, [id]);
  return user ? <h2>{user.name}</h2> : <p>Loading</p>;
}`,
  }),
  tune("invoices-route", ["abstraction", "srp", "dip"], {
    "app/api/invoices/route.ts": `import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();
export async function GET(request: Request) {
  const customer = new URL(request.url).searchParams.get('customer') ?? '';
  const invoices = await prisma.invoice.findMany({ where: { customer, paid: false }, orderBy: { due: 'asc' } });
  return Response.json(invoices.map((i) => ({ id: i.id, due: i.due, late: i.due < new Date() })));
}`,
  }),
  tune(
    "patients-page",
    ["abstraction", "srp", "dip"],
    `${ng}import { HttpClient } from '@angular/common/http';
@Component({ selector: 'app-patients', template: '<li *ngFor="let p of patients">{{ p.name }}</li>' })
export class PatientsComponent {
  private readonly http = inject(HttpClient);
  patients: { name: string }[] = [];
  ngOnInit() { this.http.get<{ name: string }[]>('/api/patients').subscribe((p) => (this.patients = p)); }
}`,
  ),
  tune(
    "stack",
    ["inheritance", "encapsulation", "lsp"],
    `export class Stack<T> extends Array<T> {
  peek(): T | undefined { return this[this.length - 1]; }
  isEmpty() { return this.length === 0; }
}`,
  ),
  tune(
    "describe-animal",
    ["polymorphism", "ocp"],
    `export class Dog { bark() { return 'Woof'; } }
export class Cat { meow() { return 'Meow'; } }
export class Cow { moo() { return 'Moo'; } }
export function speak(animal: Dog | Cat | Cow) {
  if (animal instanceof Dog) return animal.bark();
  if (animal instanceof Cat) return animal.meow();
  if (animal instanceof Cow) return animal.moo();
  return '';
}`,
  ),

  // ---------------------------------------------------------------- tune: clean
  tune(
    "injected-mailer",
    [],
    `export interface Mailer { send(to: string, text: string): Promise<void>; }
export class WelcomeService {
  constructor(private readonly mailer: Mailer) {}
  greet(email: string) { return this.mailer.send(email, 'Welcome'); }
}`,
  ),
  tune(
    "cart-reducer",
    [],
    `type Action = { type: 'add'; id: string } | { type: 'remove'; id: string } | { type: 'clear' };
export function cartReducer(state: readonly string[], action: Action): readonly string[] {
  switch (action.type) {
    case 'add': return [...state, action.id];
    case 'remove': return state.filter((id) => id !== action.id);
    case 'clear': return [];
  }
}`,
  ),
  tune(
    "create-user-dto",
    [],
    `export class CreateUserDto { name!: string; email!: string; age?: number; }`,
  ),
  tune(
    "http-errors",
    [],
    `export class HttpError extends Error { constructor(readonly status: number, message: string) { super(message); } }
export class NotFoundError extends HttpError { constructor(what: string) { super(404, what + ' was not found'); } }`,
  ),
  tune("orders-table", [], {
    "src/orders-table.tsx": `import { useOrders } from './use-orders';
export function OrdersTable({ customer }: { customer: string }) {
  const { orders, loading } = useOrders(customer);
  if (loading) return <p>Loading</p>;
  return <ul>{orders.map((o) => <li key={o.id}>{o.title}</li>)}</ul>;
}`,
    "src/use-orders.ts": `import { useQuery } from '@tanstack/react-query';
import { fetchOrders } from './orders-api';
export function useOrders(customer: string) {
  const { data = [], isLoading } = useQuery({ queryKey: ['orders', customer], queryFn: () => fetchOrders(customer) });
  return { orders: data, loading: isLoading };
}`,
    "src/orders-api.ts": `export type Order = { id: string; title: string };
export async function fetchOrders(customer: string): Promise<Order[]> { return (await fetch('/api/orders?customer=' + customer)).json(); }`,
  }),
  tune("news-page", [], {
    "app/news/page.tsx": `export default async function NewsPage() {
  const news: { id: string; title: string }[] = await (await fetch('https://example.com/news')).json();
  return <ul>{news.map((n) => <li key={n.id}>{n.title}</li>)}</ul>;
}`,
  }),
  tune(
    "error-message",
    [],
    `export class OfflineError extends Error {}
export class TimeoutError extends Error {}
export function messageFor(error: unknown) {
  if (error instanceof OfflineError) return 'You are offline';
  if (error instanceof TimeoutError) return 'That took too long';
  return 'Something went wrong';
}`,
  ),
  tune(
    "logger-factory",
    [],
    `export interface Logger { log(text: string): void; }
class ConsoleLogger implements Logger { log(text: string) { console.log(text); } }
class SilentLogger implements Logger { log() { /* tests run quietly */ } }
export class LoggerFactory { create(quiet: boolean): Logger { return quiet ? new SilentLogger() : new ConsoleLogger(); } }`,
  ),
  tune(
    "theme-store",
    [],
    `${ng}import { BehaviorSubject } from 'rxjs';
@Injectable({ providedIn: 'root' })
export class ThemeStore {
  private readonly theme = new BehaviorSubject<'light' | 'dark'>('light');
  readonly theme$ = this.theme.asObservable();
  toggle() { this.theme.next(this.theme.value === 'light' ? 'dark' : 'light'); }
}`,
  ),
  tune(
    "exporters",
    [],
    `export abstract class Exporter {
  export(rows: string[][]) { return this.header() + rows.map((r) => this.row(r)).join('\\n'); }
  protected header() { return ''; }
  protected abstract row(cells: string[]): string;
}
export class CsvExporter extends Exporter { protected row(cells: string[]) { return cells.join(','); } }
export class MarkdownExporter extends Exporter {
  protected override header() { return '# Export\\n'; }
  protected row(cells: string[]) { return '| ' + cells.join(' | ') + ' |'; }
}`,
  ),

  // ---------------------------------------------------------------- held-out: problems
  held(
    "user-import",
    ["srp"],
    `import { createHash } from 'node:crypto';
import { Pool } from 'pg';
export class UserImport {
  private readonly errors: string[] = [];
  constructor(private readonly pool: Pool) {}
  parse(csv: string) { return csv.split('\\n').slice(1).map((line) => { const [email, password] = line.split(','); return { email, password }; }); }
  check(email: string) { if (!email.includes('@')) this.errors.push(email); return email.includes('@'); }
  hash(password: string) { return createHash('sha256').update(password).digest('hex'); }
  async save(email: string, hash: string) { await this.pool.query('insert into users values ($1, $2)', [email, hash]); }
  renderSummary() { return '<ul>' + this.errors.map((e) => '<li>' + e + '</li>').join('') + '</ul>'; }
  async run(csv: string) { for (const u of this.parse(csv)) if (this.check(u.email)) await this.save(u.email, this.hash(u.password)); return this.renderSummary(); }
}`,
  ),
  held("checkout", ["srp"], {
    "src/checkout.js": `import fs from 'node:fs/promises';
export async function checkout(cart, user, mail) {
  if (!user.email.includes('@')) throw new Error('Bad email');
  if (cart.length === 0) throw new Error('Empty cart');
  let total = 0;
  for (const item of cart) total += item.price * item.count;
  if (user.country === 'IN') total *= 1.18;
  if (user.points > 100) total *= 0.9;
  const invoice = ['INVOICE', ...cart.map((i) => i.name.padEnd(20) + i.price.toFixed(2)), 'TOTAL ' + total.toFixed(2)].join('\\n');
  await fs.writeFile('invoices/' + Date.now() + '.txt', invoice);
  const stock = JSON.parse(await fs.readFile('stock.json', 'utf8'));
  for (const item of cart) stock[item.id] -= item.count;
  await fs.writeFile('stock.json', JSON.stringify(stock));
  await mail.send(user.email, invoice);
  return total;
}`,
  }),
  held(
    "notify",
    ["ocp", "polymorphism"],
    `declare const smtp: any, twilio: any, firebase: any, slack: any;
export async function notify(channel: string, to: string, text: string) {
  if (channel === 'email') await smtp.send({ to, subject: 'Notice', text });
  else if (channel === 'sms') await twilio.messages.create({ to, body: text });
  else if (channel === 'push') await firebase.send({ token: to, notification: { body: text } });
  else if (channel === 'slack') await slack.chat.postMessage({ channel: to, text });
  else throw new Error('Unknown channel ' + channel);
}`,
  ),
  held(
    "discounts",
    ["ocp", "polymorphism"],
    `export class DiscountCalculator {
  calculate(customerType: string, amount: number): number {
    switch (customerType) {
      case 'regular': return amount * 0.02;
      case 'silver': return amount * 0.05 + 5;
      case 'gold': return amount * 0.1 + 20;
      case 'employee': return Math.min(amount * 0.3, 500);
      default: return 0;
    }
  }
}`,
  ),
  held(
    "square",
    ["lsp", "inheritance"],
    `export class Rectangle {
  constructor(protected width: number, protected height: number) {}
  setWidth(width: number) { this.width = width; }
  setHeight(height: number) { this.height = height; }
  area() { return this.width * this.height; }
}
export class Square extends Rectangle {
  constructor(side: number) { super(side, side); }
  override setWidth(width: number) { this.width = width; this.height = width; }
  override setHeight(height: number) { this.width = height; this.height = height; }
}`,
  ),
  held(
    "chart-widget",
    ["lsp", "inheritance"],
    `${ng}import { Subscription } from 'rxjs';
@Component({ template: '' })
export class WidgetComponent {
  protected readonly subscriptions = new Subscription();
  ngOnDestroy() { this.subscriptions.unsubscribe(); }
}
@Component({ selector: 'app-chart', template: '<canvas></canvas>' })
export class ChartWidgetComponent extends WidgetComponent {
  private readonly timer = setInterval(() => this.draw(), 1000);
  private draw() { console.log('draw'); }
  override ngOnDestroy() { clearInterval(this.timer); }
}`,
  ),
  held(
    "printer",
    ["isp", "lsp"],
    `export interface Machine { print(doc: string): void; scan(): string; fax(doc: string, to: string): void; }
export class OfficeMachine implements Machine {
  print(doc: string) { console.log(doc); }
  scan() { return 'scan'; }
  fax(doc: string, to: string) { console.log(to, doc); }
}
export class HomePrinter implements Machine {
  print(doc: string) { console.log(doc); }
  scan() { return ''; }
  fax(doc: string, to: string) { return; }
}`,
  ),
  held(
    "reminders",
    ["dip"],
    `import twilio from 'twilio';
export class TwilioClient {
  readonly #api = twilio(process.env.SID, process.env.TOKEN);
  text(to: string, body: string) { return this.#api.messages.create({ to, body, from: '+100' }); }
}
export class ReminderService {
  readonly #client: TwilioClient;
  constructor() { this.#client = new TwilioClient(); }
  remind(phone: string, when: Date) { return this.#client.text(phone, 'Appointment at ' + when.toISOString()); }
}`,
  ),
  held("report-page", ["dip"], {
    "src/report-api.ts": `${ng}import { HttpClient } from '@angular/common/http';
@Injectable({ providedIn: 'root' })
export class ReportApi { constructor(private readonly http: HttpClient) {} load() { return this.http.get<string[]>('/reports'); } }`,
    "src/report-page.component.ts": `${ng}import { HttpClient, HttpXhrBackend } from '@angular/common/http';
import { ReportApi } from './report-api';
@Component({ selector: 'app-report', template: '{{ rows.length }}' })
export class ReportPageComponent {
  rows: string[] = [];
  private readonly api = new ReportApi(new HttpClient(new HttpXhrBackend({ build: () => new XMLHttpRequest() })));
  ngOnInit() { this.api.load().subscribe((rows) => (this.rows = rows)); }
}`,
  }),
  held("thermostat", ["encapsulation"], {
    "src/thermostat.js": `export class Thermostat {
  constructor() { this.target = 20; }
  setTarget(degrees) {
    if (degrees < 5 || degrees > 30) throw new RangeError('Out of range');
    this.target = degrees;
  }
  heatingNeeded(current) { return current < this.target; }
}`,
  }),
  held(
    "permissions",
    ["encapsulation"],
    `export class PermissionRegistry {
  readonly #roles = new Map<string, Set<string>>();
  grant(role: string, permission: string) {
    if (role === 'guest' && permission.startsWith('admin')) throw new Error('Not allowed');
    this.#roles.set(role, (this.#roles.get(role) ?? new Set()).add(permission));
  }
  get roles() { return this.#roles; }
}`,
  ),
  held("products-router", ["abstraction", "srp", "dip"], {
    "src/products.js": `const express = require('express');
const mongoose = require('mongoose');
const Product = mongoose.model('Product', new mongoose.Schema({ name: String, price: Number, stock: Number }));
const router = express.Router();
router.get('/products', async (req, res) => {
  const products = await Product.find({ stock: { $gt: 0 } }).sort({ price: 1 }).limit(20);
  res.json(products);
});
module.exports = router;`,
  }),
  held("weather-widget", ["abstraction", "srp", "dip"], {
    "src/weather.jsx": `import axios from 'axios';
import { useEffect, useState } from 'react';
export const Weather = ({ city }) => {
  const [temp, setTemp] = useState(null);
  useEffect(() => {
    axios.get('https://api.weather.test/v1/now', { params: { city }, headers: { 'x-key': 'demo' } }).then(({ data }) => setTemp(data.main.temp - 273.15));
  }, [city]);
  return <span>{temp === null ? '…' : temp.toFixed(1) + ' °C'}</span>;
};`,
  }),
  held(
    "car",
    ["inheritance"],
    `export class Engine {
  protected running = false;
  start() { this.running = true; }
  stop() { this.running = false; }
  changeOil() { this.stop(); }
}
export class Car extends Engine {
  constructor(readonly plate: string) { super(); }
  drive() { if (!this.running) this.start(); return this.plate + ' is moving'; }
}`,
  ),
  held(
    "form-fields",
    ["inheritance"],
    `export class Field { constructor(readonly name: string) {} label() { return this.name; } }
export class InputField extends Field { value = ''; type() { return 'text'; } }
export class FormattedField extends InputField { format() { return this.value.trim(); } }
export class NumericField extends FormattedField { override type() { return 'number'; } override format() { return Number(this.value).toFixed(2); } }
export class CurrencyField extends NumericField { override format() { return '$' + super.format(); } }`,
  ),
  held(
    "payment-fees",
    ["polymorphism", "ocp"],
    `export class Card { constructor(readonly amount: number, readonly foreign: boolean) {} }
export class BankTransfer { constructor(readonly amount: number) {} }
export class Wallet { constructor(readonly amount: number, readonly provider: string) {} }
export function fee(payment: Card | BankTransfer | Wallet) {
  let result = 0;
  if (payment instanceof Card) { result = payment.amount * (payment.foreign ? 0.035 : 0.02); }
  if (payment instanceof BankTransfer) { result = 1; }
  if (payment instanceof Wallet) { result = payment.provider === 'x' ? 0 : payment.amount * 0.01; }
  return result;
}`,
  ),

  // ---------------------------------------------------------------- held-out: clean
  held(
    "product-repository",
    [],
    `import type { Pool } from 'pg';
export class ProductRepository {
  constructor(private readonly pool: Pool) {}
  async find(id: string) { return (await this.pool.query('select * from products where id = $1', [id])).rows[0]; }
  async remove(id: string) { await this.pool.query('delete from products where id = $1', [id]); }
}`,
  ),
  held(
    "users-controller",
    [],
    `import { Controller, Get, Param } from '@nestjs/common';
import { UsersService } from './users.service';
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}
  @Get(':id') one(@Param('id') id: string) { return this.users.find(id); }
}`,
  ),
  held(
    "money",
    [],
    `export class Money {
  private constructor(readonly cents: number, readonly currency: string) {}
  static of(cents: number, currency: string) { return new Money(cents, currency); }
  add(other: Money) { if (other.currency !== this.currency) throw new Error('Currencies differ'); return new Money(this.cents + other.cents, this.currency); }
}`,
  ),
  held("avatar", [], {
    "src/avatar.tsx": `type Props = { src: string; name: string; size?: number; onClick?: () => void };
export function Avatar({ src, name, size = 32, onClick }: Props) {
  return <button onClick={onClick} aria-label={name}><img src={src} alt="" width={size} height={size} /></button>;
}`,
  }),
  held(
    "shipping",
    [],
    `export interface Shipping { cost(kg: number): number; }
class Standard implements Shipping { cost(kg: number) { return 5 + kg; } }
class Express implements Shipping { cost(kg: number) { return 15 + kg * 2; } }
const options: Record<string, Shipping> = { standard: new Standard(), express: new Express() };
export function shippingCost(option: string, kg: number) { const s = options[option]; if (!s) throw new Error('Unknown option'); return s.cost(kg); }`,
  ),
  held(
    "search-box",
    [],
    `${ng}@Component({ selector: 'app-search', template: '<input [value]="term" (input)="update($event)"><button *ngIf="term" (click)="clear()">Clear</button>' })
export class SearchBoxComponent {
  term = '';
  update(event: Event) { this.term = (event.target as HTMLInputElement).value; }
  clear() { this.term = ''; }
}`,
  ),
  held(
    "panel",
    [],
    `${ng}@Component({ template: '' })
export class PanelComponent { protected open = false; ngOnInit() { this.open = true; } }
@Component({ selector: 'app-help', template: '{{ topic }}' })
export class HelpPanelComponent extends PanelComponent { topic = ''; override ngOnInit() { super.ngOnInit(); this.topic = 'Start here'; } }`,
  ),
  held(
    "to-date",
    [],
    `export function toDate(value: string | number | Date): Date {
  if (value instanceof Date) return value;
  if (typeof value === 'number') return new Date(value);
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) throw new RangeError('Not a date: ' + value);
  return parsed;
}`,
  ),
  held(
    "rate-limiter",
    [],
    `export class RateLimiter {
  #hits: number[] = [];
  constructor(private readonly max: number, private readonly windowMs: number, private readonly now: () => number = Date.now) {}
  allow() {
    const since = this.now() - this.windowMs;
    this.#hits = this.#hits.filter((t) => t > since);
    if (this.#hits.length >= this.max) return false;
    this.#hits.push(this.now());
    return true;
  }
}`,
  ),
  held(
    "event-log",
    [],
    `export class EventLog {
  private readonly entries: string[] = [];
  add(entry: string) { this.entries.push(entry); }
  all(): readonly string[] { return [...this.entries]; }
  get size() { return this.entries.length; }
}`,
  ),

  ...(learned as unknown as Sample[]),
  ...(heldOut as unknown as Sample[]),
];
