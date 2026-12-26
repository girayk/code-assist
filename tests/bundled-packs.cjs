const { loadPacks, packLocation } = require("../.build/pack");

// The generated fixtures describe the packs that the plugin ships. All other
// packs of the catalog have their own programs in `npm run test:catalog`.
const shipped = new Set(require("../scripts/bundled-packs.json"));
module.exports = loadPacks("packs").filter((p) => shipped.has(packLocation(p)));
