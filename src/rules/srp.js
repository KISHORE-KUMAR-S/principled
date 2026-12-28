import ts from 'typescript';
import { HOOKS, lineCount } from '../ast.js';
import { ClassModel } from '../class-model.js';
import { kindOf } from '../packages.js';

export const classSize = {
  id: 'srp/class-size',
  description: 'A class stays under a line and method limit',
  severity: 'warn',
  options: { maxLines: 400, maxMethods: 20 },
  create: ({ options, report }) => ({
    class(c) {
      const lines = lineCount(c.node);
      // Angular decides which hooks exist, so they don't count against the class.
      const methods = c.methods.filter((m) => !HOOKS.has(m.name) && !ts.isAccessor(m.node)).length;
      const over = [];
      if (lines > options.maxLines) over.push(`${lines} lines (max ${options.maxLines})`);
      if (methods > options.maxMethods) over.push(`${methods} methods (max ${options.maxMethods})`);
      if (over.length) report(c.node.name ?? c.node, c.name, `${c.name} has ${over.join(' and ')}. Split out what changes for a different reason`);
    },
  }),
};

export const functionSize = {
  id: 'srp/function-size',
  description: 'A method or function stays under a line limit',
  severity: 'warn',
  options: { maxLines: 60 },
  create: ({ options, report }) => ({
    class(c) {
      for (const m of c.methods) {
        const lines = lineCount(m.node);
        if (lines > options.maxLines) report(m.node.name, `${c.name}.${m.name}`, `${c.name}.${m.name} has ${lines} lines (max ${options.maxLines}). Move steps into smaller, named methods`);
      }
    },
    function(f) {
      const lines = lineCount(f.node);
      if (!f.isComponent && lines > options.maxLines) report(f.nameNode, f.name, `${f.name} has ${lines} lines (max ${options.maxLines}). Move steps into smaller, named functions`);
    },
  }),
};

export const componentSize = {
  id: 'srp/component-size',
  description: 'A React function component stays under a line and useState limit',
  severity: 'warn',
  options: { maxLines: 250, maxStates: 7 },
  create: ({ options, report }) => ({
    function(f) {
      if (!f.isComponent) return;
      const lines = lineCount(f.node);
      const over = [];
      if (lines > options.maxLines) over.push(`${lines} lines (max ${options.maxLines})`);
      if (f.stateCount > options.maxStates) over.push(`${f.stateCount} useState calls (max ${options.maxStates})`);
      if (over.length) report(f.nameNode, f.name, `${f.name} has ${over.join(' and ')}. Move state into a hook, or markup into smaller components`);
    },
  }),
};

export const maxDependencies = {
  id: 'srp/max-dependencies',
  description: 'A class is given few dependencies, by constructor or inject()',
  severity: 'warn',
  options: { max: 7 },
  create: ({ options, report }) => ({
    class(c) {
      const count = c.dependencies.length;
      if (count > options.max) report(c.node.name ?? c.node, c.name, `${c.name} has ${count} dependencies (max ${options.max}). Group those used together behind one service, or split the class`);
    },
  }),
};

export const cohesion = {
  id: 'srp/cohesion',
  description: 'The methods of a class work on shared state (the template counts as a user of it)',
  severity: 'warn',
  options: {},
  create: ({ report }) => ({
    class(c) {
      const users = c.methods.map((m) => ({ name: m.name, uses: ClassModel.membersUsed(m.node) }));
      if (users.some((u) => !u.uses)) return; // `this` is passed on, so anything may be shared
      const groups = [];
      const join = (names, method) => {
        const touching = groups.filter((g) => names.some((n) => g.names.has(n)));
        const merged = { names: new Set(names), methods: method ? [method] : [] };
        for (const g of touching) {
          g.names.forEach((n) => merged.names.add(n));
          for (const m of g.methods) if (!merged.methods.includes(m)) merged.methods.push(m);
          groups.splice(groups.indexOf(g), 1);
        }
        groups.push(merged);
      };
      for (const u of users) if (u.uses.size) join([u.name, ...u.uses], u.name);
      if (c.templateWords.size) join([...c.templateWords]);
      const separate = groups.filter((g) => g.methods.length > 1);
      if (separate.length < 2) return;
      const list = separate.map((g) => `[${g.methods.slice(0, 3).join(', ')}${g.methods.length > 3 ? ', …' : ''}]`).join(' and ');
      report(c.node.name ?? c.node, c.name, `${c.name} has ${separate.length} groups of methods that share nothing: ${list}. Give each group its own class`);
    },
  }),
};

export const mixedIo = {
  id: 'srp/mixed-io',
  description: 'One class does not use several outside systems (files, database, e-mail, …) itself',
  severity: 'warn',
  options: { max: 1 },
  create: ({ options, project, report }) => ({
    class(c) {
      const kinds = new Set();
      // Types are fine: being given a connection isn't the same as using the package.
      const visit = (n) => {
        if (ts.isTypeNode(n) && !ts.isExpressionWithTypeArguments(n)) return;
        if (ts.isIdentifier(n)) kinds.add(kindOf(project.packageOf(n) ?? ''));
        ts.forEachChild(n, visit);
      };
      visit(c.node);
      kinds.delete(undefined);
      if (kinds.size > options.max) report(c.node.name ?? c.node, c.name, `${c.name} works with ${[...kinds].join(' and ')} itself. Give each its own class`);
    },
  }),
};
