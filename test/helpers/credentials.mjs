// Keep local .env files and inherited credentials out of offline tests.
export function blankCredentials(providers) {
  return Object.fromEntries(providers.flatMap(provider => provider.credentials.map(spec => [spec.env, ''])));
}
