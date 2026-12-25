// V1 results are immutable run records, not projections from the retired
// autonomous contact-cache engine. Kept as a no-op for stable API callers.
export async function hydrateContactsFromCache(): Promise<void> {}
