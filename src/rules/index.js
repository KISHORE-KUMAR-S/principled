import * as dip from './dip.js';
import * as isp from './isp.js';
import * as lsp from './lsp.js';
import * as ocp from './ocp.js';
import * as oop from './oop.js';
import * as srp from './srp.js';

/**
 * Every rule exported from these files. A rule is { id, description, severity, options, create(context) }.
 * create() returns any of: file(sourceFile), class(ClassModel), function(FunctionModel), node(node), finish().
 */
export const rules = [srp, ocp, lsp, isp, dip, oop].flatMap((group) => Object.values(group));
