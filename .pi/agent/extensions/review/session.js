// Pin each page to its first session. A replacement reloads the page rather than
// retrying an old action with new session credentials.
export function createSessionFetch(capability) {
  const authorization = { Authorization: `Bearer ${capability}` };
  let epoch, reloading = false;
  const connect = () => epoch ??= fetch('/api/session', { headers: authorization })
    .then(async response => {
      const value = await response.json();
      if (!response.ok) throw new Error(value.error ?? 'Could not connect to Pi.');
      return value.epoch;
    })
    .catch(error => { epoch = undefined; throw error; });

  return async (path, { headers, ...options } = {}) => {
    const response = await fetch(`/api/${path}`, {
      ...options, headers: { ...headers, ...authorization, 'X-Pi-Session': await connect() },
    });
    if (response.headers.has('X-Pi-Session-Changed') && !reloading) {
      reloading = true;
      location.reload();
    }
    return response;
  };
}
