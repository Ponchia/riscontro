// Shared by the private draft and the collector. No network or storage access.
export const maxRequests = 20;
export const maxSearches = 100;
export const plc = /^did:plc:[a-z2-7]{24}$/;
export const tagName = /^[a-zA-Z][a-zA-Z0-9_]{0,47}$/;
export const stackTag = /^[a-z0-9.+#][a-z0-9.+#-]{0,34}$/;
export const devTag = /^[a-z0-9]{1,30}$/;
