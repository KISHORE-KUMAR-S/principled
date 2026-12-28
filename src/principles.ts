export const GROUPS = {
  solid: {
    title: "SOLID principles",
    ids: ["srp", "ocp", "lsp", "isp", "dip"],
  },
  oop: {
    title: "OOP concepts",
    ids: ["encapsulation", "abstraction", "inheritance", "polymorphism"],
  },
} as const;

export type Group = keyof typeof GROUPS;

export const PRINCIPLES = [...GROUPS.solid.ids, ...GROUPS.oop.ids] as const;
export type Principle = (typeof PRINCIPLES)[number];

export const NAMES: Record<Principle, string> = {
  srp: "Single responsibility",
  ocp: "Open/closed",
  lsp: "Liskov substitution",
  isp: "Interface segregation",
  dip: "Dependency inversion",
  encapsulation: "Encapsulation",
  abstraction: "Abstraction",
  inheritance: "Inheritance",
  polymorphism: "Polymorphism",
};

/** Rule ids look like "srp/class-size". */
export const principleOf = (ruleId: string) =>
  ruleId.split("/")[0] as Principle;

export const inGroup = (ruleId: string, group: Group) =>
  (GROUPS[group].ids as readonly string[]).includes(principleOf(ruleId));
