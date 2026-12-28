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
      ["method", file(`class A { a() {\n${lines(9)}} }`), { maxLines: 5 }],
      [
        "plain function in JavaScript",
        file(`const run = async () => {\n${lines(9)}};`, "src/a.js"),
        { maxLines: 5 },
      ],
    ],
    good: [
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
        "four kinds",
        file(
          "function f(t) { if (t.k === 'a') {} else if (t.k === 'b') {} else if (t.k === 'c') {} else if (t.k === 'd') {} }",
        ),
      ],
    ],
    good: [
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
        "extends a logger",
        file("class Logger { log() {} } class Order extends Logger {}"),
      ],
    ],
    good: [
      [
        "is a logger",
        file("class Logger { log() {} } class FileLogger extends Logger {}"),
      ],
    ],
  },
  "encapsulation/no-outside-write": {
    bad: [
      [
        "assignment",
        file(
          "class Account { balance = 0; pay() { x(); } } function f(a: Account) { a.balance -= 1; }",
        ),
      ],
    ],
    good: [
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
