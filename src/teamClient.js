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
  dismissTutorial: () => request('/me/tutorial', { method: 'PUT' }),
  login: (username, password) => request('/login', { method: 'POST', body: { username, password } }),
  bootstrap: details => request('/bootstrap', { method: 'POST', body: details }),
  logout: () => request('/logout', { method: 'POST', body: {} }),
  changePassword: details => request('/password', { method: 'POST', body: details }),
  orders: () => request('/orders'),
  progress: () => request('/progress'),
  staffPerformance: (month,range) => {
    const query=new URLSearchParams(range ? {from:range.from,to:range.to} : month ? {month} : {});
    return request('/staff-performance'+(query.size ? '?'+query : ''));
  },
  clients: () => request('/clients'),
  finance: () => request('/finance'),
  updateFinance: (id, details) => request('/finance/' + encodeURIComponent(id), {method:'PUT',body:details}),
  updateFinanceGroup: details => request('/finance-group', {method:'PUT',body:details}),
  updateClient: (id, details) => request('/clients/' + encodeURIComponent(id), {method:'PATCH', body:details}),
  updateClientIntroducer: (id, details) => request('/clients/' + encodeURIComponent(id) + '/introducer', {method:'PATCH', body:details}),
  decision: (id, details) => request('/orders/' + encodeURIComponent(id) + '/decision', { method: 'POST', body: details }),
  undoWorkflow: (id, revision) => request('/orders/' + encodeURIComponent(id) + '/undo', { method: 'POST', body: {revision} }),
  users: () => request('/users'),
  orderOwners: () => request('/order-owners'),
  updatePrivateOrder: (id, details) => request('/orders/' + encodeURIComponent(id) + '/private', { method:'PUT', body:details }),
  updateUser: (id, details) => request('/users/' + encodeURIComponent(id), { method: 'PATCH', body: details }),
  createUser: details => request('/users', { method: 'POST', body: details }),
  createOrder: order => request('/orders', { method: 'POST', body: { order } }),
  createOrders: orders => request('/orders/batch', { method: 'POST', body: { orders } }),
  updateOrder: order => request('/orders/' + encodeURIComponent(order.id), { method: 'PUT', body: { order } }),
  holdOrder: (id, revision, hold) => request('/orders/' + encodeURIComponent(id) + '/hold', { method:'POST', body:{revision,hold} }),
  deleteOrder: (id, revision) => request('/orders/' + encodeURIComponent(id) + '?revision=' + encodeURIComponent(revision), { method: 'DELETE' }),
  restoreOrder: (id, revision) => request('/orders/' + encodeURIComponent(id) + '/restore', {method:'POST',body:{revision}}),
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
