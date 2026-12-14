// Muse overlay: insecure coding (!newAction) disabled; coder fails closed
// and pulls in no eslint/SES dependencies.
export class Coder {
    constructor(agent) { this.agent = agent; }
    async generateCode() { return 'Code writing is disabled (allow_insecure_coding=false). Use commands instead.'; }
}
