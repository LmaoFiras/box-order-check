async function request(path, options = {}) {
  const response = await fetch('/api/team' + path, {
    method: options.method || 'GET',
    credentials: 'same-origin',
    headers: options.body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: options.body === undefined ? undefined : JSON.stringify(options.body)
  });
  const data = response.status === 204 ? {} : await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || `Boxline request failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return data;
}

export const teamApi = {
  health: () => request('/health'),
  me: () => request('/me'),
  login: (email, password) => request('/login', { method: 'POST', body: { email, password } }),
  bootstrap: details => request('/bootstrap', { method: 'POST', body: details }),
  logout: () => request('/logout', { method: 'POST', body: {} }),
  orders: () => request('/orders'),
  users: () => request('/users'),
  createUser: details => request('/users', { method: 'POST', body: details }),
  createOrder: order => request('/orders', { method: 'POST', body: { order } }),
  updateOrder: order => request('/orders/' + encodeURIComponent(order.id), { method: 'PUT', body: { order } }),
  deleteOrder: id => request('/orders/' + encodeURIComponent(id), { method: 'DELETE' }),
  uploadFile: file => request('/files', { method: 'POST', body: file }),
  async loadFile(id) {
    const response = await fetch('/api/team/files/' + encodeURIComponent(id), { credentials: 'same-origin' });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'Could not load the stored document.');
    }
    return response.blob();
  }
};
