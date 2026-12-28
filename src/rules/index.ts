import * as abstraction from "./abstraction.ts";
import * as dip from "./dip.ts";
import * as encapsulation from "./encapsulation.ts";
import * as inheritance from "./inheritance.ts";
import * as isp from "./isp.ts";
import * as lsp from "./lsp.ts";
import * as ocp from "./ocp.ts";
import * as polymorphism from "./polymorphism.ts";
import * as srp from "./srp.ts";
import type { Rule } from "../types.ts";

/** Every rule exported from these files. See `Rule` in ../types.ts for what one looks like. */
export const rules: Rule[] = [
  srp,
  ocp,
  lsp,
  isp,
  dip,
  encapsulation,
  abstraction,
  inheritance,
  polymorphism,
].flatMap((group): Rule[] => Object.values(group));
