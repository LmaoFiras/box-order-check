export function statusTone(status) {
  return ({
    'Generated': 'generated',
    'Completed': 'completed',
    'Needs review': 'review',
    'In production': 'production',
    'Approved': 'approved',
    'On hold': 'hold',
    'Deleted': 'deleted',
    'Returned': 'returned'
  })[status] || 'neutral';
}
