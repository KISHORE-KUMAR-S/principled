import assert from "node:assert/strict";
import { test } from "node:test";
import { rules } from "../src/index.ts";
import { type Files, check } from "./helpers.ts";

const file = (text: string, name = "src/a.ts") => ({ [name]: text });
const angular =
  "declare const Injectable: any, Component: any, HttpClient: any, inject: any;\n";
const lines = (n: number) => "x();\n".repeat(n);

type Case = [label: string, files: Files, options?: object];

const cases: Record<string, { bad: Case[]; good: Case[] }> = {
  "srp/no-hidden-effect": {
    bad: [
      [
        "calculates and mails",
        file(
          'interface Mailer { send(t: string): void } export function calculateFee(a: number, mailer: Mailer) { mailer.send("x"); return a * 2; }',
        ),
      ],
    ],
    good: [
      [
        "only calculates",
        file("export function calculateFee(a: number) { return a * 2; }"),
      ],
      [
        "fills its own list",
        file(
          "export function parseAll(a: string[]) { const out = new Set<string>(); for (const x of a) out.add(x); return out; }",
        ),
      ],
      [
        "says that it sends",
        file(
          'interface Mailer { send(t: string): void } export function sendFee(mailer: Mailer) { mailer.send("x"); }',
        ),
      ],
    ],
  },
  "srp/no-query-in-route": {
    bad: [
      [
        "SQL in the handler",
        file(
          "app.get('/users', async (req, res) => { res.json(await db.query('SELECT * FROM users')); });",
        ),
      ],
    ],
    good: [
      [
        "through a service",
        file(
          "app.get('/users', async (req, res) => { res.json(await users.all()); });",
        ),
      ],
      [
        "SQL in a repository",
        file(
          "export class Users { all() { return this.db.query('SELECT * FROM users'); } }",
        ),
      ],
    ],
  },
  "ocp/no-repeated-kind-check": {
    bad: [
      [
        "two functions test the same kind",
        file(
          "type Kind = 'a' | 'b' | 'c'; function f(kind: Kind) { if (kind === 'a') return 1; if (kind === 'b') return 2; return 3; } function g(kind: Kind) { if (kind === 'a') return 4; if (kind === 'b') return 5; return 6; }",
        ),
      ],
    ],
    good: [
      [
        "one place",
        file(
          "type Kind = 'a' | 'b' | 'c'; function f(kind: Kind) { if (kind === 'a') return 1; if (kind === 'b') return 2; return 3; }",
        ),
      ],
      [
        "factories",
        file(
          "type Kind = 'a' | 'b'; class A {} class B {} function f(kind: Kind) { if (kind === 'a') return new A(); if (kind === 'b') return new B(); } function g(kind: Kind) { if (kind === 'a') return new A(); if (kind === 'b') return new B(); }",
        ),
      ],
    ],
  },
  "ocp/no-mode-flags": {
    bad: [
      [
        "Angular inputs",
        file(
          `declare const Input: any; ${angular}@Component({}) class List { @Input() forPicking = false; @Input() forReturns = false; @Input() forCounting = false; }`,
        ),
      ],
      [
        "React props",
        file(
          "interface P { asCard: boolean; asRow: boolean; asTile: boolean } export function Item(p: P) { return <p/>; }",
          "src/a.tsx",
        ),
      ],
    ],
    good: [
      [
        "states are not modes",
        file(
          "interface P { isOpen: boolean; isLoading: boolean; isDisabled: boolean } export function Item(p: P) { return <p/>; }",
          "src/a.tsx",
        ),
      ],
    ],
  },
  "ocp/no-filter-chain": {
    bad: [
      [
        "one if per filter",
        file(
          "function f(j, c) { if (c.a && j.a !== c.a) return false; if (c.b && j.b !== c.b) return false; if (c.c && j.c !== c.c) return false; if (c.d && j.d !== c.d) return false; return true; }",
        ),
      ],
    ],
    good: [
      [
        "three",
        file(
          "function f(j, c) { if (c.a && j.a !== c.a) return false; if (c.b && j.b !== c.b) return false; if (c.c && j.c !== c.c) return false; return true; }",
        ),
      ],
    ],
  },
  "ocp/no-copied-branch": {
    bad: [
      [
        "same block four times",
        file(
          `function f(o) { ${["a", "b", "c", "d"].map((n) => `if (o.${n}) {\n  x(${n});\n  y('${n}');\n}`).join("\n")} }`,
        ),
      ],
    ],
    good: [
      [
        "different blocks",
        file(
          `function f(o) { ${["a", "b + 1", "c()", "-d"].map((n) => `if (o) {\n  x(${n});\n  y();\n}`).join("\n")} }`,
        ),
      ],
    ],
  },
  "lsp/no-changed-argument": {
    bad: [
      [
        "one of two changes it",
        file(
          "interface F { run(a: { n: number[] }): unknown } class A implements F { run(a: { n: number[] }) { return [...a.n]; } } class B implements F { run(a: { n: number[] }) { const { n } = a; n[0] = 1; return a; } }",
        ),
      ],
    ],
    good: [
      [
        "both fill it",
        file(
          "interface F { run(a: { n: number }): void } class A implements F { run(a: { n: number }) { a.n = 1; } } class B implements F { run(a: { n: number }) { a.n = 2; } }",
        ),
      ],
    ],
  },
  "lsp/no-narrowed-argument": {
    bad: [
      [
        "casts it",
        file(
          "interface Shape {} interface Circle extends Shape { r: number } interface D { draw(s: Shape): void } class C implements D { draw(s: Shape) { x((s as Circle).r); } }",
        ),
      ],
      [
        "refuses what others accept",
        file(
          "interface S { send(t: string): void } class A implements S { send(t: string) { x(t); } } class B implements S { send(t: string) { if (t.length > 9) throw new Error(); x(t); } }",
        ),
      ],
    ],
    good: [
      [
        "all have the same limit",
        file(
          "interface S { send(t: string): void } class A implements S { send(t: string) { if (!t) throw new Error(); } } class B implements S { send(t: string) { if (!t) throw new Error(); } }",
        ),
      ],
    ],
  },
  "lsp/no-dropped-prop": {
    bad: [
      [
        "disabled is lost",
        file(
          'import type { ButtonHTMLAttributes } from "react"; export function Btn({ disabled, ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) { return <button {...rest} className={disabled ? "a" : "b"} />; }',
          "src/a.tsx",
        ),
      ],
    ],
    good: [
      [
        "passed on",
        file(
          'import type { ButtonHTMLAttributes } from "react"; export function Btn({ disabled, ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) { return <button {...rest} disabled={disabled} />; }',
          "src/a.tsx",
        ),
      ],
    ],
  },
  "isp/no-wide-dependency": {
    bad: [
      [
        "one of seven",
        file(
          "interface Api { a(): void; b(): void; c(): void; d(): void; e(): void; f(): void; g(): void } export function run(api: Api) { api.a(); }",
        ),
      ],
    ],
    good: [
      [
        "a small interface",
        file(
          "interface Api { a(): void; b(): void } export function run(api: Api) { api.a(); }",
        ),
      ],
      [
        "passed on whole",
        file(
          "interface Api { a(): void; b(): void; c(): void; d(): void; e(): void; f(): void; g(): void } export function run(api: Api) { api.a(); other(api); }",
        ),
      ],
    ],
  },
  "isp/no-filler-object": {
    bad: [
      [
        "made up for a component",
        file(
          "export function Page({ city }) { const b = { id: '', name: '', mail: '', card: null, city }; return <Card item={b} />; }",
          "src/a.tsx",
        ),
      ],
    ],
    good: [
      [
        "blank form",
        file(
          "export function Page() { const b = { id: '', name: '', mail: '', card: null }; return <Form item={b} />; }",
          "src/a.tsx",
        ),
      ],
      [
        "new record",
        file(
          "export function create(city) { return { id: '', name: '', mail: '', card: null, city }; }",
        ),
      ],
    ],
  },
  "dip/no-concrete-dependency": {
    bad: [
      [
        "asks for SMTP",
        {
          "src/smtp.ts": "export class SmtpMailer { send() {} }",
          "src/a.ts":
            "import { SmtpMailer } from './smtp'; export function remind(m: SmtpMailer) { m.send(); }",
        },
      ],
    ],
    good: [
      [
        "asks for a mailer",
        {
          "src/mailer.ts": "export interface Mailer { send(): void }",
          "src/a.ts":
            "import type { Mailer } from './mailer'; export function remind(m: Mailer) { m.send(); }",
        },
      ],
      [
        "wiring",
        {
          "src/smtp.ts": "export class SmtpMailer { send() {} }",
          "src/main.ts":
            "import { SmtpMailer } from './smtp'; function start(m: SmtpMailer) { m.send(); }",
        },
      ],
    ],
  },
  "dip/no-infrastructure-import": {
    bad: [
      [
        "ready-made client",
        file(
          "import { crm } from '../infrastructure/crm'; export async function find(id) { return crm.fetch(id); }",
        ),
      ],
    ],
    good: [
      [
        "given as a parameter",
        file("export async function find(crm, id) { return crm.fetch(id); }"),
      ],
      [
        "wiring",
        file(
          "import { crm } from '../infrastructure/crm'; export function start() { crm.connect(); }",
          "src/main.ts",
        ),
      ],
    ],
  },
  "dip/no-vendor-contract": {
    bad: [
      [
        "database type in an interface",
        file(
          "import type { QueryResult } from 'pg'; export interface Orders { find(id: string): Promise<QueryResult>; }",
        ),
      ],
    ],
    good: [
      [
        "own types",
        file(
          "interface Order { id: string } export interface Orders { find(id: string): Promise<Order>; }",
        ),
      ],
    ],
  },
  "abstraction/no-leaked-response": {
    bad: [
      [
        "from a service",
        file(
          "import { HttpResponse } from '@angular/common/http'; export class Api { load(): Promise<HttpResponse<string>> { return x(); } }",
        ),
      ],
      [
        "from a hook",
        file(
          "import axios, { AxiosResponse } from 'axios'; import { useState } from 'react'; export function useUsers() { const [r, setR] = useState<AxiosResponse>(); return r; }",
        ),
      ],
    ],
    good: [
      [
        "private",
        file(
          "import { HttpResponse } from '@angular/common/http'; export class Api { private load(): Promise<HttpResponse<string>> { return x(); } }",
        ),
      ],
      [
        "interceptor",
        file(
          "import type { AxiosResponse } from 'axios'; export function authInterceptor(r: AxiosResponse): AxiosResponse { return r; }",
        ),
      ],
    ],
  },
  "abstraction/no-repeated-parsing": {
    bad: [
      [
        "two functions split it",
        file(
          "export function f(o) { return o.slot.split('|')[0]; } export function g(o) { return o.slot.split('|')[1]; }",
        ),
      ],
    ],
    good: [
      ["one place", file("export function f(o) { return o.slot.split('|'); }")],
      [
        "file extension",
        file(
          "export function f(o) { return o.name.split('.')[0]; } export function g(o) { return o.name.split('.')[1]; }",
        ),
      ],
    ],
  },
  "abstraction/no-magic-index": {
    bad: [
      [
        "row positions in a component",
        file(
          "export function Row({ r }) { return <p>{r[0]} {r[1]} {r[2]} {r[3]}</p>; }",
          "src/a.tsx",
        ),
      ],
    ],
    good: [
      [
        "where data is loaded",
        file(
          "export function toUser(r) { return { a: r[0], b: r[1], c: r[2], d: r[3] }; }",
        ),
      ],
    ],
  },
  "abstraction/no-exposed-steps": {
    bad: [
      [
        "all steps in one callback",
        file(
          "export function f(agent) { return () => { agent.open(); agent.login(); agent.write(); agent.run(); agent.close(); }; }",
        ),
      ],
      [
        "five steps in order",
        file(
          "export function f(agent) { agent.open(); agent.login(); agent.write(); agent.run(); agent.close(); }",
        ),
      ],
    ],
    good: [
      [
        "Node.js file functions",
        file(
          "import fs from 'node:fs'; export function f(p) { const d = fs.openSync(p); fs.fstatSync(d); fs.readSync(d); fs.writeSync(d); fs.closeSync(d); }",
        ),
      ],
      [
        "draws on a canvas",
        file(
          "export function f(ctx) { ctx.save(); ctx.beginPath(); ctx.rect(); ctx.fill(); ctx.stroke(); ctx.restore(); }",
        ),
      ],
      [
        "calls spread over separate callbacks",
        file(
          "export function f(agent) { return { a: () => agent.open(), b: () => agent.login(), c: () => agent.write(), d: () => agent.run(), e: () => agent.close() }; }",
        ),
      ],
      ["one method", file("export function f(agent) { agent.run(); }")],
    ],
  },
  "encapsulation/no-private-access": {
    bad: [
      [
        "with brackets",
        file(
          "class A { private n = 1; go() {} } export function f(a: A) { return a['n']; }",
        ),
      ],
      [
        "with as any",
        file(
          "class A { private n = 1; go() {} } export function f(a: A) { return (a as any).n; }",
        ),
      ],
    ],
    good: [
      [
        "a public member",
        file(
          "class A { n = 1; go() {} } export function f(a: A) { return a['n']; }",
        ),
      ],
    ],
  },
  "encapsulation/no-changed-input": {
    bad: [
      [
        "Angular input",
        file(
          `declare const Input: any; ${angular}@Component({}) class List { @Input() items: string[] = []; undo() { this.items.pop(); } }`,
        ),
      ],
      [
        "React prop",
        file(
          "export function List({ items }) { items.sort(); return <p/>; }",
          "src/a.tsx",
        ),
      ],
    ],
    good: [
      [
        "a copy",
        file(
          "export function List({ items }) { const own = [...items].sort(); return <p>{own}</p>; }",
          "src/a.tsx",
        ),
      ],
      [
        "its own field",
        file(
          `${angular}@Component({}) class List { items: string[] = []; undo() { this.items.pop(); } }`,
        ),
      ],
      [
        "a ref",
        file(
          "export function List({ inputRef }) { inputRef.current = 1; return <p/>; }",
          "src/a.tsx",
        ),
      ],
    ],
  },
  "encapsulation/no-global-element": {
    bad: [
      [
        "by id",
        file(
          `${angular}@Component({}) class Chart { draw() { document.getElementById('chart'); } }`,
        ),
      ],
    ],
    good: [["outside a component", file("document.getElementById('chart');")]],
  },
  "encapsulation/no-remote-control": {
    bad: [
      [
        "a service sets its fields",
        file(
          "class Job { status = 1; at = 0; constructor(readonly id: string) {} } class Jobs { start(j: Job) { j.status = 2; j.at = 1; } stop(j: Job) { j.status = 3; } }",
        ),
      ],
    ],
    good: [
      [
        "it has its own methods",
        file(
          "class Job { status = 1; at = 0; constructor(readonly id: string) {} start() { this.status = 2; } } class Jobs { start(j: Job) { j.start(); } stop(j: Job) { j.start(); } }",
        ),
      ],
    ],
  },
  "inheritance/no-component-inheritance": {
    bad: [
      [
        "extends a component",
        file(
          "class Card extends React.Component { render() { return null; } } class BigCard extends Card {}",
          "src/a.tsx",
        ),
      ],
    ],
    good: [
      [
        "extends React only",
        file(
          "class Card extends React.Component { render() { return null; } }",
          "src/a.tsx",
        ),
      ],
    ],
  },
  "inheritance/no-fragile-override": {
    bad: [
      [
        "counts twice",
        file(
          "class A { add(n: number) { x(n); } addAll(l: number[]) { for (const n of l) this.add(n); } } class B extends A { c = 0; add(n: number) { this.c++; super.add(n); } addAll(l: number[]) { this.c += l.length; super.addAll(l); } }",
        ),
      ],
    ],
    good: [
      [
        "counts once",
        file(
          "class A { add(n: number) { x(n); } addAll(l: number[]) { for (const n of l) this.add(n); } } class B extends A { c = 0; add(n: number) { this.c++; super.add(n); } }",
        ),
      ],
    ],
  },
  "inheritance/no-extends-for-fields": {
    bad: [
      [
        "a message is not a member",
        file(
          "interface Member { id: string } interface Message extends Member { body: string } export function make(m: Member, body: string): Message { return { ...m, body }; }",
        ),
      ],
    ],
    good: [
      [
        "a kind of it",
        file(
          "interface User { id: string } interface AdminUser extends User { level: number } export function make(u: User): AdminUser { return { ...u, level: 1 }; }",
        ),
      ],
    ],
  },
  "srp/class-size": {
    bad: [
      [
        "too many methods",
        file("class A { a() {} b() {} c() {} }"),
        { maxMethods: 2 },
      ],
    ],
    good: [
      [
        "lifecycle hooks are free",
        file("class A { a() {} b() {} ngOnInit() {} }"),
        { maxMethods: 2 },
      ],
      [
        "accessors are not methods",
        file("class A { a() {} get b() { return 1; } set b(v) {} }"),
        { maxMethods: 1 },
      ],
    ],
  },
  "srp/component-size": {
    bad: [
      [
        "too many states",
        file(
          "export function Page() { const a = useState(1); const b = useState(2); return <p/>; }",
          "src/a.tsx",
        ),
        { maxStates: 1 },
      ],
    ],
    good: [
      [
        "a hook is not a component",
        file(
          "export function usePage() { useState(1); useState(2); }",
          "src/a.tsx",
        ),
        { maxStates: 1 },
      ],
    ],
  },
  "srp/function-size": {
    bad: [
      [
        "just over the limit, with a small object",
        file(
          `function f() {\n${lines(90)}return {\n${"a: 1,\n".repeat(12)}};\n}`,
        ),
      ],
      [
        "a long function inside an object",
        file(`function plugin() {
return { load() {
${lines(120)}} };
}`),
      ],
      [
        "long next to a table",
        file(`function f() {
const t = {
${"a: 1,\n".repeat(50)}};
${lines(110)}}`),
      ],
      [
        "function of 101 lines, by default",
        file(`function f() {\n${lines(99)}}`),
      ],
      [
        "method of 101 lines, by default",
        file(`class A {\na() {\n${lines(99)}}\n}`),
      ],
      [
        "61 lines, with the limit set to 60",
        file(`function f() {\n${lines(59)}}`),
        { maxLines: 60 },
      ],
      ["method", file(`class A { a() {\n${lines(9)}} }`), { maxLines: 5 }],
      [
        "plain function in JavaScript",
        file(`const run = async () => {\n${lines(9)}};`, "src/a.js"),
        { maxLines: 5 },
      ],
    ],
    good: [
      [
        "one long table",
        file(`function f() {
return {
${"a: 1,\n".repeat(120)}};
}`),
      ],
      [
        "an object of short functions",
        file(`function plugin() {
return {
${"a() {\n},\n".repeat(60)}};
}`),
      ],
      [
        "one long drawing",
        file(
          `function icon() {
return <svg>
${"<path/>\n".repeat(120)}</svg>;
}`,
          "src/a.jsx",
        ),
      ],
      [
        "function of 100 lines, by default",
        file(`function f() {\n${lines(98)}}`),
      ],
      [
        "method of 100 lines, by default",
        file(`class A {\na() {\n${lines(98)}}\n}`),
      ],
      [
        "component has its own rule",
        file(`function Page() {\n${lines(9)} return <p/>; }`, "src/a.jsx"),
        { maxLines: 5 },
      ],
    ],
  },
  "srp/max-dependencies": {
    bad: [
      [
        "inject() and constructor add up",
        file(
          `${angular}@Injectable() class A { x = inject(X); constructor(private y: Y) {} }`,
        ),
        { max: 1 },
      ],
      [
        "plain class given services",
        file(
          "class X { go() {} } interface Y { go(): void } class A { constructor(x: X, y: Y) {} }",
        ),
        { max: 1 },
      ],
    ],
    good: [
      [
        "plain data is not a dependency",
        file("class A { constructor(a: string, b: number, c: { d: 1 }) {} }"),
        { max: 1 },
      ],
    ],
  },
  "srp/cohesion": {
    bad: [
      [
        "two separate halves",
        file(
          "class A { x = 1; y = 1; a() { this.x; } b() { this.x; } c() { this.y; } d() { this.y; } }",
        ),
      ],
    ],
    good: [
      [
        "the inline template joins them",
        file(
          `${angular}@Component({ template: '{{ x }} {{ y }}' }) class A { x = 1; y = 1; a() { this.x; } b() { this.x; } c() { this.y; } d() { this.y; } }`,
        ),
      ],
      [
        "so does a templateUrl",
        {
          ...file(
            `${angular}@Component({ templateUrl: './a.html' }) class A { x = 1; y = 1; a() { this.x; } b() { this.x; } c() { this.y; } d() { this.y; } }`,
          ),
          "src/a.html": "{{ x }}{{ y }}",
        },
      ],
      [
        "getter and setter pairs",
        file(
          "class A { #x = 1; #y = 1; get x() { return this.#x; } set x(v) { this.#x = v; } get y() { return this.#y; } set y(v) { this.#y = v; } }",
        ),
      ],
    ],
  },
  "ocp/no-scattered-switch": {
    bad: [
      [
        "same union in three places",
        file(
          `type K = 'a' | 'b' | 'c'; ${[1, 2, 3].map((n) => `function f${n}(k: K) { switch (k) { case 'a': case 'b': case 'c': return 1; } }`).join("\n")}`,
        ),
      ],
    ],
    good: [
      [
        "once is fine",
        file(
          "type K = 'a' | 'b' | 'c'; function f(k: K) { switch (k) { case 'a': case 'b': case 'c': return 1; } }",
        ),
      ],
    ],
  },
  "lsp/no-refused-override": {
    bad: [
      [
        "returns without doing it",
        file(
          "class A { go() { x(); } } class B extends A { go() { return; } }",
        ),
      ],
      [
        "throws, base in another file",
        {
          "src/bird.ts": "export class Bird { fly() { return 1; } }",
          "src/a.ts":
            "import { Bird } from './bird'; class Penguin extends Bird { fly(): number { throw new Error('no'); } }",
        },
      ],
      [
        "throws, base is abstract",
        file(
          "abstract class A { abstract go(): Promise<void>; } class B extends A { async go() { throw new Error('not supported'); } }",
        ),
      ],
      [
        "returns null, which the base never does",
        file(
          "class A { go(): string { return x(); } } class B extends A { go(): any { return null; } }",
        ),
      ],
      [
        "returns null, which is only allowed deeper in the answer",
        file(
          "class A { go(): Promise<{ a: string | null }> { return x(); } } class B extends A { go(): any { return null; } }",
        ),
      ],
      [
        "returns undefined, where the base answers null",
        file(
          "class A { go(): string | null { return x(); } } class B extends A { go(): any { return undefined; } }",
        ),
      ],
    ],
    good: [
      [
        "real override",
        file(
          "class A { go() { return 1; } } class B extends A { go() { return 2; } }",
        ),
      ],
      [
        "comment explains it",
        file(
          "class A { go() { x(); } } class B extends A { go() { /* nothing to do */ } }",
        ),
      ],
      [
        "null is a normal answer",
        file(
          "class A { async go(): Promise<string | null> { return x(); } } class B extends A { async go() { return null; } }",
        ),
      ],
      [
        "undefined is a normal answer of an abstract base's override",
        file(
          "abstract class A { abstract go(): string | undefined; } class B extends A { go(): string | undefined { return x(); } } class C extends B { go() { return undefined; } }",
        ),
      ],
      [
        "null is a normal answer, by JSDoc",
        file(
          "class A {\n/** @returns {string | null} */\ngo() { return x(); } } class B extends A { go() { return null; } }",
          "src/a.js",
        ),
      ],
      [
        "null is a normal answer, by the short JSDoc form",
        file(
          "class A {\n/** @returns {?string} */\ngo() { return x(); } } class B extends A { go() { return null; } }",
          "src/a.js",
        ),
      ],
      [
        "the base also answers null, without saying so in a type",
        file(
          "class A { go() { return this.child ? this.child.go() : null; } } class B extends A { go() { return null; } }",
          "src/a.js",
        ),
      ],
      [
        "meant to throw",
        file(
          "class A { fail(m: string): never { x(m); throw new Error(m); } } class B extends A { fail(m: string): never { throw new TypeError(m); } }",
        ),
      ],
      [
        "the base only has a comment",
        file(
          "class A { go() { /* for subclasses */ } } class B extends A { go() {} }",
        ),
      ],
      [
        "a stand-in for a test",
        file(
          "class A { go() { x(); } } class FakeA extends A { go() { throw new Error('unexpected call'); } }",
          "packages/a/tests/harness.ts",
        ),
      ],
    ],
  },
  "lsp/call-super-hook": {
    bad: [
      [
        "forgets super",
        file(
          "class A { ngOnDestroy() { x(); } } class B extends A { ngOnDestroy() { y(); } }",
        ),
      ],
    ],
    good: [
      [
        "calls super",
        file(
          "class A { ngOnDestroy() { x(); } } class B extends A { ngOnDestroy() { super.ngOnDestroy(); y(); } }",
        ),
      ],
    ],
  },
  "isp/max-interface-methods": {
    bad: [
      [
        "methods and function fields",
        file("interface A { a(): void; b: () => void }"),
        { max: 1 },
      ],
    ],
    good: [
      ["data fields", file("interface A { a: string; b: number }"), { max: 1 }],
    ],
  },
  "isp/max-props": {
    bad: [
      [
        "typed props",
        file(
          "interface P { a: 1; b: 2; c: 3 } export function Card(p: P) { return <p/>; }",
          "src/a.tsx",
        ),
        { max: 2 },
      ],
      [
        "memo and React.FC",
        file(
          "type P = { a: 1; b: 2; c: 3 }; export const Card: React.FC<P> = memo((p) => <p/>);",
          "src/a.tsx",
        ),
        { max: 2 },
      ],
      [
        "JavaScript",
        file("export function Card({ a, b, c }) { return <p/>; }", "src/a.jsx"),
        { max: 2 },
      ],
    ],
    good: [
      [
        "inherited HTML props",
        file(
          "interface H { x: 1; y: 2; z: 3 } interface P extends H { a: 1 } export function Card(p: P) { return <p/>; }",
          "src/a.tsx",
        ),
        { max: 2 },
      ],
    ],
  },
  "isp/no-empty-implementation": {
    bad: [
      [
        "empty method",
        file("interface I { a(): void } class A implements I { a() {} }"),
      ],
    ],
    good: [
      [
        "null object",
        file("interface I { a(): void } class NoopA implements I { a() {} }"),
      ],
    ],
  },
  "dip/no-new-service": {
    bad: [
      [
        "a job class that does the work itself",
        {
          "src/job.ts":
            "import axios from 'axios'; export class SendMailTask { run() { return axios.get('x'); } }",
          "src/a.ts":
            "import { SendMailTask } from './job'; class A { go() { return new SendMailTask().run(); } }",
        },
      ],
      [
        "a client that queues something",
        file(
          "class QueueClient { schedule() {} } class A { go() { new QueueClient().schedule(); } }",
        ),
      ],
      [
        "a logger without a name",
        file(
          "class AppLogger { info() {} } class A { log = new AppLogger(); }",
        ),
      ],
      [
        "put on its own object",
        file(
          "class ApiClient { load() {} } class A { options: { api?: ApiClient } = {}; init() { this.options.api = new ApiClient(); } }",
        ),
      ],
      [
        "a manager that uses another module",
        {
          "src/m.ts":
            "import { sessions } from './db'; export class SessionManager { count() { return sessions.length; } }",
          "src/db.ts": "export const sessions: string[] = [];",
          "src/a.ts":
            "import { SessionManager } from './m'; class A { sessions = new SessionManager(); }",
        },
      ],
      [
        "a manager that is given a service",
        {
          "src/m.ts":
            "export interface Db { find(): string } export class SessionManager { constructor(private db: Db) {} find() { return this.db.find(); } }",
          "src/a.ts":
            "import { SessionManager, type Db } from './m'; class A { sessions: SessionManager; constructor(db: Db) { this.sessions = new SessionManager(db); } }",
        },
      ],
      [
        "a class that calls fetch",
        {
          "src/m.ts": "export class Loader { load() { return fetch('x'); } }",
          "src/a.ts":
            "import { Loader } from './m'; class A { loader = new Loader(); }",
        },
      ],

      [
        "a create method that keeps it for itself",
        file(
          "class ApiClient { constructor(...a: unknown[]) {} load() {} } class A { createOrder() { const api = new ApiClient('x'); api.load(); } }",
        ),
      ],
      [
        "options without a call back",
        file(
          "class ApiClient { constructor(...a: unknown[]) {} load() {} } class A { api = new ApiClient({ onError: () => console.log('x') }); }",
        ),
      ],
      [
        "a default from its own field",
        file(
          "class ApiClient { load() {} } class A { #api?: ApiClient; get() { this.#api = this.#api ?? new ApiClient(); } }",
        ),
      ],
      [
        "with settings the constructor was given",
        file(
          "class DbClient { constructor(url: string) {} load() {} } class A { db: DbClient; constructor(url: string) { this.db = new DbClient(url); } }",
        ),
      ],
      [
        "made in a method, from a fixed value",
        file(
          "class DbClient { constructor(url: string) {} load() {} } class A { run(id: string) { const url = 'db://x'; const db = new DbClient(url); db.load(); } }",
        ),
      ],
      [
        "only a callback uses the parameter",
        file(
          "class DbClient { constructor(log: () => void) {} load() {} } class A { run(id: string) { const db = new DbClient(() => console.log(id)); db.load(); } }",
        ),
      ],
      [
        "@Injectable",
        {
          "src/s.ts": `${angular}@Injectable() export class Api {}`,
          "src/a.ts": "import { Api } from './s'; const a = new Api();",
        },
      ],
      [
        "kept in a field, same file",
        file("class ApiClient {} class A { api = new ApiClient(); }"),
      ],
      [
        "plain Node.js class",
        {
          "src/s.js": "export class UserRepository {}",
          "src/a.js":
            "import { UserRepository } from './s.ts'; class UserService { constructor() { this.repo = new UserRepository(); } }",
        },
      ],
    ],
    good: [
      [
        "an error named after a technology",
        {
          "src/e.ts": "export class SlackInstallError extends Error {}",
          "src/a.ts":
            "import { SlackInstallError } from './e'; class A { go() { throw new SlackInstallError('x'); } wrap() { const e = new SlackInstallError('y'); return [e]; } }",
        },
      ],
      [
        "a controller mounted on a router",
        {
          "src/c.ts": "export class UserController { router = {}; list() {} }",
          "src/a.ts":
            "import { UserController } from './c'; class Api { app: any; constructor(app: any) { this.app = app; this.app.use('/users', new UserController().router); } }",
        },
      ],
      [
        "a job put on a queue",
        {
          "src/job.ts":
            "import axios from 'axios'; export class SendMailTask { schedule(to: string) { return axios.get(to); } }",
          "src/a.ts":
            "import { SendMailTask } from './job'; class A { async go() { await new SendMailTask().schedule('x'); } }",
        },
      ],
      [
        "a logger with the name of its owner",
        file(
          "class AppLogger { constructor(name: string) {} info() {} } class A { log = new AppLogger('a'); } class B { log = new AppLogger(B.name); }",
        ),
      ],
      [
        "plugged into the settings it was given",
        file(
          "class ApiClient { load() {} } class Plugin { static configure(config: { api: { client?: ApiClient } }) { config.api.client = new ApiClient(); } }",
        ),
      ],
      [
        "a manager that only keeps state",
        {
          "src/m.ts":
            "import { Subject } from 'rxjs'; export interface Options { many: boolean; same: (a: string) => boolean } export class SelectionManager { changes = new Subject(); #items: string[] = []; constructor(private o: Options) {} add(i: string) { if (this.o.many) this.#items.push(i); } }",
          "src/a.ts":
            "import { SelectionManager } from './m'; class A { selection = new SelectionManager({ many: true, same: () => true }); }",
        },
      ],
      [
        "a class whose own parameter is called fetch",
        {
          "src/m.ts":
            "export class Loader { load(fetch: () => string) { return fetch(); } }",
          "src/a.ts":
            "import { Loader } from './m'; class A { loader = new Loader(); }",
        },
      ],

      [
        "a method that selects one",
        {
          "src/api.ts": "export class MailClient { load() {} }",
          "src/a.ts":
            "import { MailClient } from './api'; class A { selectClient() { return new MailClient(); } }",
        },
      ],
      [
        "a factory method",
        {
          "src/api.ts":
            "export class ApiClient { constructor(url: string) {} load() {} }",
          "src/a.ts":
            "import { ApiClient } from './api'; class A { #url = 'x'; createClient() { return new ApiClient(this.#url); } }",
        },
      ],
      [
        "a part that calls back into its owner",
        file(
          "class ApiClient { constructor(...a: unknown[]) {} load() {} } class A { api = new ApiClient({ onError: () => this.stop() }); stop() {} }",
        ),
      ],
      [
        "a default chosen with ? :",
        file(
          "class ApiClient { load() {} } class A { api: ApiClient; constructor(api?: ApiClient) { this.api = !api ? new ApiClient() : api; } }",
        ),
      ],
      [
        "a default from optional settings",
        file(
          "class ApiClient { load() {} } class A { api: ApiClient; constructor(o?: { api?: ApiClient }) { this.api = (o && o.api) || new ApiClient(); } }",
        ),
      ],
      [
        "a list of every implementation",
        file(
          "class ApiClient { load() {} } class MailClient { load() {} } class A { all = [new ApiClient(), new MailClient()]; }",
        ),
      ],
      [
        "creates itself, as a singleton",
        file(
          "class ApiClient { static #one?: ApiClient; load() {} static get() { const one = new ApiClient(); return (ApiClient.#one ??= one); } }",
        ),
      ],
      [
        "a default that callers can replace",
        file(
          "class ApiClient { load() {} } class A { api: ApiClient; constructor(api?: ApiClient) { this.api = api ?? new ApiClient(); } }",
        ),
      ],
      [
        "a default parameter",
        file(
          "class ApiClient { load() {} } class A { constructor(private api = new ApiClient()) {} }",
        ),
      ],
      [
        "a part that needs its owner",
        file(
          "class PageClient { constructor(owner: A) {} load() {} } class A { page = new PageClient(this); }",
        ),
      ],
      [
        "made from what the method was given",
        file(
          "class FileClient { constructor(path: string) {} load() {} } class A { open(path: string) { const full = path + '/x'; const c = new FileClient(full); c.load(); } }",
        ),
      ],
      [
        "one for each item of a list",
        file(
          "class FileClient { constructor(path: string) {} load() {} } class A { paths = ['a']; open() { for (const p of this.paths) { const c = new FileClient(p); c.load(); } } }",
        ),
      ],
      [
        "configured in a NestJS decorator",
        {
          "src/pipe.ts": `${angular}@Injectable() export class IdPipe {}`,
          "src/a.ts":
            "import { IdPipe } from './pipe'; declare const Controller: any, Param: any; @Controller('x') class XController { get(@Param('id', new IdPipe()) id: number) { return id; } }",
        },
      ],
      [
        "a mapper creates a database entity",
        {
          "src/user.ts":
            "import { Column, Entity } from 'typeorm'; @Entity() export class UserEntity { @Column() name = ''; }",
          "src/a.ts":
            "import { UserEntity } from './user'; class UserMapper { map(name: string) { const user = new UserEntity(); user.name = name; return user; } }",
        },
      ],
      [
        "registered with NestJS at startup",
        {
          "src/s.ts": `${angular}@Injectable() export class TimingInterceptor {}`,
          "src/main.ts":
            "import { TimingInterceptor } from './s'; function bootstrap(app: any) { app.useGlobalInterceptors(new TimingInterceptor()); }",
        },
      ],
      [
        "picks an implementation",
        {
          "src/a.ts": "export class AStore { go() {} }",
          "src/b.ts": "export class BStore { go() {} }",
          "src/c.ts":
            "import { AStore } from './a'; import { BStore } from './b'; class Chooser { pick(x) { return x ? new AStore() : new BStore(); } }",
        },
      ],
      [
        "wiring outside a class",
        {
          "src/s.ts": "export class UserRepository {}",
          "src/main.ts":
            "import { UserRepository } from './s'; const repo = new UserRepository();",
        },
      ],
      [
        "a factory beside it",
        file(
          "class ApiClient {} class A { make() { return new ApiClient(); } }",
        ),
      ],
      [
        "plain objects",
        {
          "src/s.ts": "export class Point {}",
          "src/a.ts":
            "import { Point } from './s'; class A { p = new Point(); }",
        },
      ],
      [
        "useFactory",
        {
          "src/s.ts": `${angular}@Injectable() export class Api {}`,
          "src/a.ts":
            "import { Api } from './s'; const p = { useFactory: () => new Api() };",
        },
      ],
    ],
  },
  "dip/import-boundaries": {
    bad: [
      [
        "forbidden layer",
        {
          "src/shared/a.ts": "import { b } from '../screens/b';",
          "src/screens/b.ts": "export const b = 1;",
        },
        { forbid: [{ from: "src/shared", to: "src/screens" }] },
      ],
      [
        "forbidden layer, with folders written as ./src/…/",
        {
          "src/shared/a.ts": "import { b } from '../screens/b';",
          "src/screens/b.ts": "export const b = 1;",
        },
        { forbid: [{ from: "./src/shared/", to: "./src/screens" }] },
      ],
      [
        "require()",
        {
          "src/shared/a.js": "const b = require('../screens/b');",
          "src/screens/b.js": "module.exports = 1;",
        },
        { forbid: [{ from: "src/shared", to: "src/screens" }] },
      ],
      [
        "path alias",
        {
          "tsconfig.json":
            '{"compilerOptions":{"baseUrl":".","paths":{"@/*":["src/*"]}}}',
          "src/shared/a.ts": "import { b } from '@/screens/b';",
          "src/screens/b.ts": "export const b = 1;",
        },
        { forbid: [{ from: "src/shared", to: "src/screens" }] },
      ],
    ],
    good: [
      [
        "the allowed direction",
        {
          "src/screens/a.ts": "import { b } from '../shared/b';",
          "src/shared/b.ts": "export const b = 1;",
        },
        { forbid: [{ from: "src/shared", to: "src/screens" }] },
      ],
    ],
  },
  "dip/isolated-folders": {
    bad: [
      [
        "siblings",
        {
          "src/f/one/a.ts": "import { b } from '../two/b';",
          "src/f/two/b.ts": "export const b = 1;",
        },
        { folders: ["src/f"] },
      ],
    ],
    good: [
      [
        "own files",
        {
          "src/f/one/a.ts": "import { b } from './b';",
          "src/f/one/b.ts": "export const b = 1;",
        },
        { folders: ["src/f"] },
      ],
    ],
  },
  "srp/mixed-io": {
    bad: [
      [
        "files and e-mail",
        file(
          "import fs from 'node:fs'; import mail from 'nodemailer'; class A { a() { fs.readFileSync('x'); mail.createTransport(); } }",
        ),
      ],
    ],
    good: [
      [
        "one system",
        file(
          "import fs from 'node:fs'; class A { a() { fs.readFileSync('x'); } }",
        ),
      ],
      [
        "only as a type",
        file(
          "import fs from 'node:fs'; import { Pool } from 'pg'; class A { constructor(private p: Pool) {} a() { fs.readFileSync('x'); } }",
        ),
      ],
    ],
  },
  "ocp/no-type-chain": {
    bad: [
      [
        "data types with one of its own",
        file(
          "function f(type) { if (type === 'string') { f0(); } else if (type === 'number') { f1(); } else if (type === 'boolean') { f2(); } else if (type === 'currency') { f3(); } }",
        ),
      ],
      [
        "changes with one of its own",
        file(
          "function f(action) { if (action === 'create') { f0(); } else if (action === 'update') { f1(); } else if (action === 'delete') { f2(); } else if (action === 'archive') { f3(); } }",
        ),
      ],
      [
        "names from two fixed sets",
        file(
          "function f(type) { if (type === 'left') { f0(); } else if (type === 'right') { f1(); } else if (type === 'day') { f2(); } else if (type === 'month') { f3(); } }",
        ),
      ],
      [
        "a library's field that takes any text",
        {
          "node_modules/lib/package.json":
            '{"name":"lib","version":"1.0.0","types":"index.d.ts"}',
          "node_modules/lib/index.d.ts":
            "export interface Part { type: string; }",
          "src/a.ts":
            "import type { Part } from 'lib'; declare function f0(): void, f1(): void, f2(): void, f3(): void; export function f(part: Part) { if (part.type === 'text') { f0(); } else if (part.type === 'call') { f1(); } else if (part.type === 'result') { f2(); } else if (part.type === 'step') { f3(); } }",
        },
      ],
      [
        "kinds of its own that end like syntax",
        file(
          "function f(kind) { if (kind === 'bankStatement') { f0(); } else if (kind === 'invoice') { f1(); } else if (kind === 'receipt') { f2(); } else if (kind === 'letter') { f3(); } }",
        ),
      ],

      [
        "creates something and does more",
        file(
          "function f(kind) { switch (kind) { case 'a': log(); return createA(); case 'b': log(); return createB(); case 'c': log(); return createC(); } }",
        ),
      ],
      [
        "three kinds and another branch that works",
        file(
          "function f(size) { if (size === 'small') { a(); } else if (size === 'medium') { b(); } else if (size === 'large') { c(); } else { d(); } }",
        ),
      ],
      [
        "methods of its own next to HTTP's",
        file(
          "function f(method, body) { switch (method) { case 'GET': go(body); break; case 'POST': go(body); break; case 'SYNC': go(body); break; } }",
        ),
      ],
      [
        "a switch with an ordinary default",
        file(
          "function f(kind) { switch (kind) { case 'a': x(); break; case 'b': y(); break; case 'c': z(); break; default: w(); } }",
        ),
      ],
      [
        "one-letter names",
        file(
          "function f(size) { if (size === 's') {} else if (size === 'm') {} else if (size === 'l') {} else if (size === 'x') {} }",
        ),
      ],
      [
        "four kinds",
        file(
          "function f(t) { if (t.k === 'a') {} else if (t.k === 'b') {} else if (t.k === 'c') {} else if (t.k === 'd') {} }",
        ),
      ],
    ],
    good: [
      [
        "the basic data types",
        file(
          "function f(type) { if (type === 'string') { f0(); } else if (type === 'number') { f1(); } else if (type === 'integer') { f2(); } else if (type === 'boolean') { f3(); } else if (type === 'array') { f4(); } }",
        ),
      ],
      [
        "log levels",
        file(
          "function f(level, m) { switch (level) { case 'error': f0(); break; case 'warn': f1(); break; case 'info': f2(); break; case 'debug': f3(); break; } }",
        ),
      ],
      [
        "create, read, update and delete",
        file(
          "function f(action) { if (action === 'create') { f0(); } else if (action === 'read') { f1(); } else if (action === 'update') { f2(); } else if (action === 'delete') { f3(); } }",
        ),
      ],
      [
        "units of time",
        file(
          "function f(unit) { if (unit === 'hours') { f0(); } else if (unit === 'days') { f1(); } else if (unit === 'months') { f2(); } else if (unit === 'years') { f3(); } }",
        ),
      ],
      [
        "alignments",
        file(
          "function f(align) { if (align === 'left') { f0(); } else if (align === 'center') { f1(); } else if (align === 'right') { f2(); } else if (align === 'justify') { f3(); } }",
        ),
      ],
      [
        "operating systems",
        file(
          "function f(platform) { if (platform === 'win32') { f0(); } else if (platform === 'darwin') { f1(); } else if (platform === 'linux') { f2(); } else if (platform === 'android') { f3(); } }",
        ),
      ],
      [
        "the nodes of a syntax tree",
        file(
          "function f(node) { if (node.type === 'Identifier') { f0(); } else if (node.type === 'ObjectPattern') { f1(); } else if (node.type === 'ArrayPattern') { f2(); } else if (node.type === 'RestElement') { f3(); } }",
        ),
      ],
      [
        "the nodes of a syntax tree, as an enum",
        file(
          "function f(node) { switch (node.type) { case T.JSXElement: f0(); break; case T.CallExpression: f1(); break; case T.ReturnStatement: f2(); break; } }",
        ),
      ],
      [
        "kinds that a library defines",
        {
          "node_modules/lib/package.json":
            '{"name":"lib","version":"1.0.0","types":"index.d.ts"}',
          "node_modules/lib/index.d.ts":
            "export interface Part { type: 'text' | 'call' | 'result' | 'step'; }",
          "src/a.ts":
            "import type { Part } from 'lib'; declare function f0(): void, f1(): void, f2(): void, f3(): void; export function f(part: Part) { if (part.type === 'text') { f0(); } else if (part.type === 'call') { f1(); } else if (part.type === 'result') { f2(); } else if (part.type === 'step') { f3(); } }",
        },
      ],
      [
        "a test with its own ending",
        {
          "src/a.servertest.ts":
            "function f(size) { if (size === 's') { f0(); } else if (size === 'm') { f1(); } else if (size === 'l') { f2(); } else if (size === 'x') { f3(); } }",
          "src/b.ts": "export const b = 1;",
        },
      ],

      [
        "one kind, with different conditions",
        file(
          "function f(type, n) { if (type === 'a' && n > 1) { x(); } else if (type === 'a' && n > 2) { y(); } else if (type === 'a' && n > 3) { z(); } else if (type === 'a') { w(); } }",
        ),
      ],
      [
        "a factory that loads each module",
        file(
          "async function f(kind) { switch (kind) { case 'a': { const { createA } = await import('./a'); return createA(); } case 'b': return createB(); case 'c': return createC(); } }",
        ),
      ],
      [
        "the values of a language",
        file(
          "function f(value) { if (value === 'true') { a(); } else if (value === 'false') { b(); } else if (value === 'null') { c(); } else { d(); } }",
        ),
      ],
      [
        "JavaScript's own types",
        file(
          "function f(v) { if (typeof v === 'string') { a(); } else if (typeof v === 'number') { b(); } else if (typeof v === 'boolean') { c(); } else if (typeof v === 'object') { d(); } }",
        ),
      ],
      [
        "HTTP methods",
        file(
          "function f(method, body) { switch (method) { case 'GET': go(body); break; case 'POST': go(body); break; case 'DELETE': go(body); break; } }",
        ),
      ],
      [
        "a parser that also tests letters",
        file(
          "function f(c) { if (c === '/') { a(); } else if (c === 'b') { b(); } else if (c === 'f') { c(); } else if (c === 'n') { d(); } else if (c === 'r') { e(); } }",
        ),
      ],
      [
        "a parser testing each character",
        file(
          "function f(ch) { if (ch === '{') { a(); } else if (ch === '}') { b(); } else if (ch === '/*') { c(); } else if (ch === '|') { d(); } }",
        ),
      ],
      [
        "a switch the compiler keeps complete",
        file(
          "function f(kind) { switch (kind) { case 'a': x(); break; case 'b': y(); break; case 'c': z(); break; default: kind satisfies never; } }",
          "src/a.ts",
        ),
      ],
      [
        "keyboard keys",
        file(
          "function f(e) { if (e.key === 'a') {} else if (e.key === 'b') {} else if (e.key === 'c') {} else if (e.key === 'd') {} }",
        ),
      ],
      [
        "different values",
        file(
          "function f(a, b) { if (a === 'a') {} else if (a === 'b') {} else if (b === 'c') {} else if (b === 'd') {} }",
        ),
      ],
    ],
  },
  "encapsulation/no-bypassed-check": {
    bad: [
      [
        "a locked state",
        file(
          "class A { state = { locked: false }; set(next: { locked: boolean }) { if (this.state.locked) throw new Error(); this.state = next; } }",
        ),
      ],
      [
        "a setting that is stored",
        file(
          "class A { key = ''; private config = { secret: '' }; init() { if (!this.config.secret) throw new Error(); this.key = this.config.secret; } }",
        ),
      ],
      [
        "a full list",
        file(
          "class A { items: string[] = []; #names: string[] = []; add(n: string) { if (this.#names.length > 9) throw new Error(); this.items.push(n); } }",
        ),
      ],
      [
        "an empty name is not allowed",
        file(
          "class A { name = 'a'; rename(name: string) { if (!name) throw new Error(); this.name = name; } }",
        ),
      ],
      [
        "a counter with a limit",
        file(
          "class A { used = 0; #limit = 9; step() { if (this.used >= this.#limit) throw new Error(); this.used++; } }",
        ),
      ],
      [
        "a status that may only change once",
        file(
          "class A { status = 'draft'; send() { if (this.status !== 'draft') throw new Error(); this.status = 'sent'; } }",
        ),
      ],
      [
        "the check is about its state",
        file(
          "class A { items: string[] = []; #open = true; add(n: string) { if (!this.#open) throw new Error(); this.items.push(n); } }",
        ),
      ],
      [
        "the second check is the one that counts",
        file(
          "class A { n = 0; set(n: number, ok: boolean) { if (!ok) throw new Error(); if (n < 0) throw new Error(); this.n = n; } }",
        ),
      ],
      [
        "a database model's ordinary field",
        file(
          "declare const Table: any, Column: any; @Table({}) class Doc { @Column title = ''; cache = ''; rename(t: string) { if (!t) throw new Error(); this.cache = t; } }",
        ),
      ],
      [
        "checked before adding to a public list",
        file(
          "class A { items: number[] = []; add(n: number) { if (n < 0) throw new Error(); this.items.push(n); } }",
        ),
      ],
      [
        "checked, but public",
        file(
          "class A { n = 0; set(n: number) { if (n < 0) throw new Error(); this.n = n; } }",
        ),
      ],
      [
        "plain JavaScript",
        file(
          "class A { set(n) { if (n < 0) throw new Error(); this.n = n; } }",
          "src/a.js",
        ),
      ],
    ],
    good: [
      [
        "a missing setting",
        file(
          "class A { db = ''; private config = { secret: '', url: '' }; init() { if (!this.config.secret) throw new Error(); this.db = this.config.url; } }",
        ),
      ],
      [
        "only asks whether it is connected",
        file(
          "class Pool { end() {} } class A { pool?: Pool = new Pool(); stop() { if (!this.pool) throw new Error(); this.pool = undefined; } }",
        ),
      ],
      [
        "only asks whether something was found",
        file(
          "class Pool { end() {} } class A { pool?: Pool; use(p: Pool | null) { if (p === null) throw new Error(); this.pool = p; } }",
        ),
      ],
      [
        "clears a service, not a list",
        file(
          "class Cache { clear() {} } class A { cache = new Cache(); #n = 1; go(n: number) { if (n > this.#n) throw new Error(); this.cache.clear(); } }",
        ),
      ],
      [
        "a flag next to the check",
        file(
          "class A { isSaving = false; #actions = ['a']; save(a: string) { if (!this.#actions.includes(a)) throw new Error(); this.isSaving = true; } }",
        ),
      ],
      [
        "the check is about something else",
        file(
          "class A { count = 0; run(ready: boolean) { if (!ready) throw new Error(); this.count++; } }",
        ),
      ],
      [
        "a database column",
        file(
          "declare const Table: any, Column: any; @Table({}) class Doc { @Column title = ''; cache = ''; rename(t: string) { if (!t) throw new Error(); this.title = t; } }",
        ),
      ],
      [
        "only a callback throws",
        file(
          "class A { open = true; api: any; close() { this.api = () => { throw new Error('closed'); }; this.open = false; } }",
        ),
      ],
      [
        "throws only after the write",
        file(
          "class A { n = 0; load(ok: boolean) { this.n = 1; if (!ok) throw new Error(); } }",
        ),
      ],
      [
        "calls a method of the project's own class",
        file(
          "class Cursor { set(s: string) { x(s); } } class A { cursor = new Cursor(); go(s: string) { if (!s) throw new Error(); this.cursor.set(s); } }",
        ),
      ],
      [
        "private",
        file(
          "class A { private n = 0; #m = 0; set(n: number) { if (n < 0) throw new Error(); this.n = n; this.#m = n; } }",
        ),
      ],
      [
        "nothing is checked",
        file("class A { n = 0; set(n: number) { this.n = n; } }"),
      ],
    ],
  },
  "encapsulation/no-leaked-collection": {
    bad: [
      [
        "private array",
        file(
          "class A { private list: string[] = []; all() { return this.list; } }",
        ),
      ],
    ],
    good: [
      [
        "a getter with a setter",
        file(
          "class A { private list: string[] = []; get all() { return this.list; } set all(v) { this.list = v; } }",
        ),
      ],
      [
        "a component getter",
        file(
          `${angular}@Component({}) class A { private list: string[] = []; get all() { return this.list; } }`,
        ),
      ],
      [
        "a copy",
        file(
          "class A { private list: string[] = []; all() { return [...this.list]; } }",
        ),
      ],
      [
        "a readonly type",
        file(
          "class A { #list: string[] = []; all(): readonly string[] { return this.#list; } }",
        ),
      ],
    ],
  },
  "inheritance/no-built-in-extends": {
    bad: [["Map", file("class A extends Map {}")]],
    good: [["Error", file("class A extends Error {}")]],
  },
  "srp/mixed-jobs": {
    bad: [
      [
        "by method names",
        file(
          "class User { validate() { a(); } save() { b(); } sendWelcome() { c(); } }",
        ),
      ],
      [
        "by what a function does",
        file(
          "import fs from 'node:fs'; function f(a) { if (!a) throw 1; if (a < 1) throw 2; let t = 0; t += a * 2; fs.writeFileSync('x', t); }",
          "src/a.js",
        ),
      ],
    ],
    good: [
      [
        "hands the work over",
        file(
          "class A { constructor(private v: V, private r: R, private m: M) {} run(x: X) { this.v.validate(x); this.r.save(x); this.m.send(x); } }",
        ),
      ],
    ],
  },
  "lsp/no-stricter-override": {
    bad: [
      [
        "a new check",
        file(
          "class A { go(n: number) { return n; } } class B extends A { go(n: number) { if (n < 1) throw new Error(); return n; } }",
        ),
      ],
    ],
    good: [
      [
        "only a callback throws",
        file(
          "class A { commands(n: number): any { return n; } } class B extends A { commands(n: number) { return { replace: () => { if (!n) throw new Error(); } }; } }",
        ),
      ],
      [
        "the same check",
        file(
          "class A { go(n: number) { if (n < 0) throw new Error(); return n; } } class B extends A { go(n: number) { if (n < 1) throw new Error(); return n; } }",
        ),
      ],
    ],
  },
  "lsp/no-surprising-override": {
    bad: [
      [
        "changes more",
        file(
          "class A { w = 0; h = 0; setW(n: number) { this.w = n; } setH(n: number) { this.h = n; } } class B extends A { setW(n: number) { this.w = n; this.h = n; } }",
        ),
      ],
    ],
    good: [
      [
        "its own field",
        file(
          "class A { w = 0; setW(n: number) { this.w = n; } } class B extends A { x = 0; setW(n: number) { this.w = n; this.x = n; } }",
        ),
      ],
    ],
  },
  "inheritance/no-extends-for-reuse": {
    bad: [
      [
        "an entity extends a logger",
        file(
          "declare const Entity: any; class Logger { log() {} } @Entity() class Order extends Logger {}",
        ),
      ],
      [
        "extends a logger",
        file("class Logger { log() {} } class Order extends Logger {}"),
      ],
    ],
    good: [
      [
        "entities share mapped members",
        file(
          "declare const Entity: any, AfterLoad: any; class EntityHelper { type = ''; @AfterLoad() setType() { this.type = 'x'; } } @Entity() class User extends EntityHelper {}",
        ),
      ],
      [
        "is a logger",
        file("class Logger { log() {} } class FileLogger extends Logger {}"),
      ],
    ],
  },
  "encapsulation/no-outside-write": {
    bad: [
      [
        "a database model's ordinary field",
        file(
          "declare const Table: any, Column: any; @Table({}) class Doc { @Column title = ''; cache = ''; go() { x(); } } function f(d: Doc) { d.cache = 'x'; }",
        ),
      ],
      [
        "adds to another object's Set",
        file(
          "class Fonts { loaded = new Set<string>(); load() { x(); } } function f(fonts: Fonts) { fonts.loaded.add('a'); }",
        ),
      ],
      [
        "assignment",
        file(
          "class Account { balance = 0; pay() { x(); } } function f(a: Account) { a.balance -= 1; }",
        ),
      ],
    ],
    good: [
      [
        "hands over a callback",
        file(
          "class Socket { onClose?: () => void; go() {} } export function f(s: Socket) { s.onClose = () => {}; }",
        ),
      ],
      [
        "sets a property of a web component",
        file(
          "declare const property: any; class Tag { @property() options = []; go() {} } export function f(t: Tag) { t.options = []; }",
        ),
      ],
      [
        "a database column",
        file(
          "declare const Table: any, Column: any; @Table({}) class Doc { @Column title = ''; cache = ''; go() { x(); } } function f(d: Doc) { d.title = 'x'; }",
        ),
      ],
      [
        "calls a method of the project's own class",
        file(
          "class Cursor { set = (s: string) => { x(s); }; } class App { cursor = new Cursor(); go() { x(); } } function f(app: App) { app.cursor.set('grab'); }",
        ),
      ],
      [
        "data class",
        file("class Point { x = 0; } function f(p: Point) { p.x = 1; }"),
      ],
      [
        "component input",
        file(
          `${angular}@Component({}) class Card { title = ''; go() {} } function f(c: Card) { c.title = 'x'; }`,
        ),
      ],
    ],
  },
  "encapsulation/no-exposed-state": {
    bad: [
      [
        "a counter on the class",
        file(
          "class LineController { static count = 0; add() { LineController.count++; } }",
        ),
      ],
      [
        "a base class that keeps the field closed elsewhere",
        file(
          "class Tab { go() {} } class MyStore extends Tab { title = 'Mine'; }",
        ),
      ],
      ["public field", file(`${angular}@Injectable() class A { items = []; }`)],
      [
        "readonly Subject",
        file(
          `${angular}@Injectable() class A { readonly items = new BehaviorSubject(1); }`,
        ),
      ],
      ["Node.js service", file("class CartStore { items = []; }", "src/a.js")],
    ],
    good: [
      [
        "a function it was given",
        file(
          "class CartStore { getUser: () => string; constructor(getUser: () => string) { this.getUser = getUser; } }",
        ),
      ],
      [
        "a wrapped function",
        file(
          "declare const computedFn: any; class CartStore { find = computedFn((id: string) => id); }",
        ),
      ],
      [
        "Svelte works it out",
        file(
          "declare const $derived: any; class CartStore { isOpen = $derived(1 > 0); }",
        ),
      ],
      [
        "a field its base class declares open",
        file(
          "class Tab { title = ''; go() {} } class MyStore extends Tab { title = 'Mine'; }",
        ),
      ],
      [
        "a constant on the class",
        file("class LineController { static id = 'line'; }"),
      ],
      [
        "private",
        file(
          `${angular}@Injectable() class A { private items = []; #b = 1; readonly c = 1; }`,
        ),
      ],
      [
        "component fields",
        file(`${angular}@Component({}) class A { items = []; }`),
      ],
    ],
  },
  "abstraction/no-http-in-component": {
    bad: [
      [
        "an address whose name ends in dataUrl",
        file(
          "export function Card(props: any) { const go = () => { const userDataUrl = '/api/users'; fetch(userDataUrl); }; return <p onClick={go}/>; }",
          "src/a.tsx",
        ),
      ],
      [
        "an address from a function called dataUrl",
        file(
          "export function Card(props: any) { const go = () => { fetch(props.dataUrl('users.json')); }; return <p onClick={go}/>; }",
          "src/a.tsx",
        ),
      ],
      [
        "window.fetch",
        file(
          "export function Card() { window.fetch('/x'); return <p/>; }",
          "src/a.tsx",
        ),
      ],
      [
        "globalThis.fetch",
        file(
          "export function Card() { globalThis.fetch('/x'); return <p/>; }",
          "src/a.tsx",
        ),
      ],
      [
        "axios under another name",
        file(
          "import http from 'axios'; export function Card() { http.get('/x'); return <p/>; }",
          "src/a.tsx",
        ),
      ],
      [
        "XMLHttpRequest",
        file(
          "export function Card() { const r = new XMLHttpRequest(); r.open('GET', '/x'); return <p/>; }",
          "src/a.tsx",
        ),
      ],
      [
        "React class component",
        file(
          "export class Card extends React.Component { componentDidMount() { fetch('/x'); } render() { return <p/>; } }",
          "src/a.tsx",
        ),
      ],
      [
        "Angular",
        file(`${angular}@Component({}) class A { http = inject(HttpClient); }`),
      ],
      [
        "React effect",
        file(
          "export function Page() { useEffect(() => { fetch('/x'); }); return <p/>; }",
          "src/a.tsx",
        ),
      ],
      [
        "axios",
        file(
          "import axios from 'axios'; export const Page = () => { axios.get('/x'); return <p/>; };",
          "src/a.jsx",
        ),
      ],
    ],
    good: [
      [
        "converts a data URL it was given",
        file(
          "export function Card(props: any) { const go = () => { fetch(props.photo.dataUrl!).then((r) => r.blob()); }; return <p onClick={go}/>; }",
          "src/a.tsx",
        ),
      ],
      [
        "converts an image from a canvas",
        file(
          "export function Card(props: any) { const go = () => { const image = props.canvas.toDataURL(); fetch(image).then((r) => r.blob()); }; return <p onClick={go}/>; }",
          "src/a.tsx",
        ),
      ],
      [
        "converts Base64 data",
        file(
          "export function Card(props: any) { const go = () => { const webpBase64 = props.encode(); fetch(webpBase64).then((r) => r.blob()); }; return <p onClick={go}/>; }",
          "src/a.tsx",
        ),
      ],
      [
        "reads a data URL written in the code",
        file(
          "export function Card(props: any) { const go = () => { fetch('data:text/plain,hi').then((r) => r.text()); }; return <p onClick={go}/>; }",
          "src/a.tsx",
        ),
      ],
      [
        "checks an axios error",
        file(
          "import axios from 'axios'; export function Card() { if (axios.isAxiosError(e)) x(); return <p/>; }",
          "src/a.tsx",
        ),
      ],
      [
        "an own object with a fetch method",
        file(
          "export function Card() { store.fetch('/x'); return <p/>; }",
          "src/a.tsx",
        ),
      ],
      [
        "a class that is not a component",
        file(
          "export class Api extends Base { load() { return fetch('/x'); } }",
          "src/a.tsx",
        ),
      ],
      [
        "Next.js Server Component",
        file(
          "export default async function Page() { await fetch('/x'); return <p/>; }",
          "app/page.tsx",
        ),
      ],
      ["hook", file("export function useX() { fetch('/x'); }", "src/a.tsx")],
    ],
  },
  "abstraction/no-db-in-route": {
    bad: [
      [
        "Prisma edge client",
        file(
          "import { PrismaClient } from '@prisma/client/edge'; export async function GET() {}",
          "app/api/users/route.ts",
        ),
      ],
      [
        "Prisma client through import().then()",
        file(
          "export async function GET() { return import('@prisma/client').then((m) => new m.PrismaClient()); }",
          "app/api/users/route.ts",
        ),
      ],
      [
        "postgres",
        file(
          "import { sql } from 'postgres'; export async function GET() { sql; }",
          "app/api/users/route.ts",
        ),
      ],
      [
        "node:sqlite",
        file(
          "import { sql } from 'node:sqlite'; export async function GET() { sql; }",
          "app/api/users/route.ts",
        ),
      ],
      [
        "@vercel/postgres",
        file(
          "import { sql } from '@vercel/postgres'; export async function GET() { sql; }",
          "app/api/users/route.ts",
        ),
      ],
      [
        "kysely",
        file(
          "import { sql } from 'kysely'; export async function GET() { sql; }",
          "app/api/users/route.ts",
        ),
      ],
      [
        "@neondatabase/serverless",
        file(
          "import { sql } from '@neondatabase/serverless'; export async function GET() { sql; }",
          "app/api/users/route.ts",
        ),
      ],
      [
        "Prisma client through import()",
        file(
          "export async function GET() { const { PrismaClient } = await import('@prisma/client'); new PrismaClient(); }",
          "app/api/users/route.ts",
        ),
      ],
      [
        "connection as a default export",
        {
          "src/db.ts":
            "import { PrismaClient } from '@prisma/client'; export default new PrismaClient();",
          "app/api/users/route.ts":
            "import db from '../../../src/db'; export async function GET() { db; }",
        },
      ],
      [
        "a server named api",
        file("import { Pool } from 'pg'; api.get('/users', (req, res) => {});"),
      ],
      [
        "Prisma client given to a controller",
        file(
          "import { DataSource, PrismaClient } from '@prisma/client'; @Controller('users') class UsersController { constructor(private db: PrismaClient) {} }",
        ),
      ],
      [
        "the whole Prisma package",
        file(
          "import * as prisma from '@prisma/client'; @Controller('users') class UsersController { db = new prisma.PrismaClient(); }",
        ),
      ],
      [
        "Prisma client through require",
        file(
          "const { PrismaClient } = require('@prisma/client'); router.get('/users', (req, res) => {});",
          "src/users.js",
        ),
      ],
      [
        "Next.js route handler",
        file(
          "import { PrismaClient } from '@prisma/client'; export async function GET() {}",
          "app/api/users/route.ts",
        ),
      ],
      [
        "shared connection",
        {
          "src/db.ts":
            "import { Pool } from 'pg'; export const db = new Pool();",
          "app/api/users/route.ts":
            "import { db } from '../../../src/db'; export async function GET() { db.query('x'); }",
        },
      ],
      [
        "Prisma 7 generated client",
        {
          "src/generated/prisma/client.ts": "export class PrismaClient {}",
          "src/db.ts":
            "import { PrismaClient } from './generated/prisma/client'; export const prisma: PrismaClient = new Proxy({} as PrismaClient, {});",
          "app/api/users/route.ts":
            "import { prisma } from '../../../src/db'; export async function GET() { prisma; }",
        },
      ],
      [
        "Express",
        file(
          "const { Pool } = require('pg'); router.get('/users', (req, res) => {});",
          "src/users.js",
        ),
      ],
      [
        "NestJS",
        file(
          "import { DataSource } from 'typeorm'; @Controller('users') class UsersController {}",
        ),
      ],
    ],
    good: [
      [
        "Prisma error classes",
        file(
          "import { PrismaClientKnownRequestError } from '@prisma/client/runtime/library.js'; export async function GET() { PrismaClientKnownRequestError; }",
          "app/api/users/route.ts",
        ),
      ],
      [
        "nothing but enums from the edge client",
        file(
          "import { Role } from '@prisma/client/edge'; export async function GET() { Role; }",
          "app/api/users/route.ts",
        ),
      ],
      [
        "Prisma enum through import()",
        file(
          "export async function GET() { const { Role } = await import('@prisma/client'); return Role.ADMIN; }",
          "app/api/users/route.ts",
        ),
      ],
      [
        "one Prisma enum through require()",
        file(
          "const Role = require('@prisma/client').Role; export async function GET() { return Role.ADMIN; }",
          "app/api/users/route.ts",
        ),
      ],
      [
        "an HTTP client named api",
        file("import { Pool } from 'pg'; api.post('/users', body);"),
      ],
      [
        "Prisma enums and record types",
        file(
          "import { DataSource, Prisma, type User } from '@prisma/client'; @Controller('users') class UsersController { constructor(private users: UserService) {} all(u: User, i: Prisma.UserUpdateInput) { return this.users.all(DataSource.YAHOO); } }",
        ),
      ],
      [
        "Prisma enum through require",
        file(
          "const { Role } = require('@prisma/client'); router.get('/users', (req, res) => users.all(Role.ADMIN));",
          "src/users.js",
        ),
      ],
      [
        "only types, marked one by one",
        file(
          "import { type Pool } from 'pg'; @Controller('users') class UsersController {}",
        ),
      ],
      [
        "health check route",
        file(
          "import { PrismaClient } from '@prisma/client'; export async function GET() {}",
          "app/api/health/route.ts",
        ),
      ],
      [
        "health check in an app file",
        file(
          "app.get('/health', async (req, res) => { const { sql } = await import('drizzle-orm'); });",
        ),
      ],
      [
        "through a repository",
        {
          "src/users.ts":
            "import { Pool } from 'pg'; const db = new Pool(); export const users = { all: () => db.query('x') };",
          "app/api/users/route.ts":
            "import { users } from '../../../src/users'; export async function GET() { users.all(); }",
        },
      ],
      [
        "Prisma enums are only values",
        {
          "src/generated/prisma/enums.ts": "export const Kind = 1;",
          "app/api/users/route.ts":
            "import { Kind } from '../../../src/generated/prisma/enums'; export async function GET() { Kind; }",
        },
      ],
      ["not a route", file("import { Pool } from 'pg'; cache.get('/x', 1);")],
    ],
  },
  "inheritance/max-depth": {
    bad: [
      [
        "three levels",
        file(
          "class A {} class B extends A {} class C extends B {} class D extends C {}",
        ),
      ],
    ],
    good: [
      [
        "two levels",
        file("class A {} class B extends A {} class C extends B {}"),
      ],
      ["a class extending itself does not hang", file("class A extends A {}")],
    ],
  },
  "polymorphism/no-instanceof-chain": {
    bad: [
      [
        "one if after another",
        file(
          "function f(x) { if (x instanceof A) return 1; if (x instanceof B) return 2; if (x instanceof C) return 3; }",
        ),
      ],
      [
        "three in a row",
        file(
          "function f(x) { if (x instanceof A) {} else if (x instanceof B) {} else if (x instanceof C) {} }",
        ),
      ],
    ],
    good: [
      [
        "errors",
        file(
          "function f(x) { if (x instanceof AError) return 1; if (x instanceof BError) return 2; if (x instanceof CError) return 3; }",
        ),
      ],
      [
        "two",
        file(
          "function f(x) { if (x instanceof A) {} else if (x instanceof B) {} }",
        ),
      ],
    ],
  },
};

test("every rule has cases", () =>
  assert.deepEqual(Object.keys(cases).sort(), rules.map((r) => r.id).sort()));

for (const [rule, { bad, good }] of Object.entries(cases)) {
  for (const [label, files, options] of bad)
    test(`${rule} flags: ${label}`, (t) =>
      assert.equal(check(t, rule, files, options).length, 1));
  for (const [label, files, options] of good)
    test(`${rule} allows: ${label}`, (t) =>
      assert.deepEqual(check(t, rule, files, options), []));
}

const long = `function f() {\n${lines(120)}}\n`;

for (const [label, files] of [
  ["bundled", file(`var __commonJS = (cb) => cb;\n${long}`, "src/a.js")],
  ["marked as generated", file(`/* @generated by a tool */\n${long}`)],
  ["minified", file(`${long.replaceAll("\n", "")}`.repeat(9), "src/a.js")],
  ["React's own build", file(long, "src/cjs/react.production.js")],
  ["a Storybook story", file(long, "src/a.stories.tsx")],
] as [string, Files][])
  test(`skips a file that is ${label}`, (t) =>
    assert.deepEqual(
      check(t, "srp/function-size", files, { maxLines: 0 }),
      [],
    ));

for (const [label, files] of [
  ["only mentions generated code", file(`${long}// @generated`)],
  [
    "contains one very long text",
    file(`${long}const a = "${"x".repeat(9000)}";`),
  ],
  [
    "writes a bundle's code as text",
    file(`${long}const a = "function __webpack_require__(";`),
  ],
] as [string, Files][])
  test(`checks a file that ${label}`, (t) =>
    assert.equal(
      check(t, "srp/function-size", files, { maxLines: 5 }).length,
      1,
    ));
