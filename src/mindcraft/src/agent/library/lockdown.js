// Muse overlay: insecure coding (!newAction) is disabled, so the SES coder
// sandbox is not loaded. Any attempt to use it fails closed.
export function lockdown() { throw new Error('insecure coding disabled'); }
export const makeCompartment = () => { throw new Error('insecure coding disabled'); };
