// The Steam library picks its native module like this, then adds functions to it.
var greenworks;
if (process.platform == "darwin") {
    if (process.arch == "x64") greenworks = require("./lib/greenworks-osx64");
    else if (process.arch == "ia32") greenworks = require("./lib/greenworks-osx32");
}
greenworks.ugcGetItems = function () {};
module.exports = greenworks;
