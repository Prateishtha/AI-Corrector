"use strict";

function normalize(value) {
  if (value === undefined) return { type: "undefined", value: "undefined" };
  if (typeof value === "number" && !Number.isFinite(value)) return { type: "number", value: String(value) };
  return value;
}

self.onmessage = function (event) {
  const { code, args } = event.data;
  try {
    if (!/^[A-Za-z_$][\w$]*$/.test(event.data.functionName)) throw new Error("Invalid function name.");
    const runner = new Function("args", '"use strict";\n' + code +
      '\n; if (typeof ' + event.data.functionName + ' !== "function") throw new Error("Define function ' +
      event.data.functionName + '.");\n; return ' + event.data.functionName + '(...args);');
    const result = runner(args);
    self.postMessage({ ok: true, value: normalize(result) });
  } catch (error) {
    self.postMessage({ ok: false, error: error && error.message ? error.message : String(error) });
  }
};
