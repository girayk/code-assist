// Keep the static input and the executable Nest probes on the same declarations.
function dependency(shape, target, present) {
  let declarations =
    "import {forwardRef as defer,Inject as Token} from '@nestjs/common';";
  let provider = "Reader";
  if (shape === "alias")
    provider = "{provide:'alias',useExisting:defer(()=>" + target + ")}";
  else {
    const parameter = "@Token(" + target + ") port?:unknown";
    if (shape === "base")
      declarations +=
        "class Base{constructor(" +
        parameter +
        "){}} @Injectable() class Reader extends Base{constructor(){super()}}";
    else
      declarations +=
        "@Injectable() class Reader{constructor(" + parameter + "){}}";
  }
  const members =
    "providers:[" +
    provider +
    (present ? ",{provide:'port',useValue:1}" : "") +
    "]";
  return { declarations, members };
}
module.exports = { dependency };
