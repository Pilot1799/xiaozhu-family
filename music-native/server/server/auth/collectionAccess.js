"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolveCollectionUser = resolveCollectionUser;
/** Resolve collection ownership from authenticated identity, never a display name. */
function resolveCollectionUser(requested, verified, admin, allowOpen, write) {
    if (requested === '_open' || (!requested && !verified)) {
        return allowOpen && (!write || admin) ? '_open' : null;
    }
    if (admin && requested)
        return requested;
    if (requested && requested !== verified)
        return null;
    return verified;
}
