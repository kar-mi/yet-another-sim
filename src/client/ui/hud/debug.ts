declare const __YAS_DEBUG__: boolean | undefined;

export const DEBUG_ENABLED = typeof __YAS_DEBUG__ !== "undefined" && __YAS_DEBUG__;
