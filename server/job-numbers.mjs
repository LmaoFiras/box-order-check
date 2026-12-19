export function assignJobNumber(store, order, previous = null) {
  if (previous?.jobOrderDetails?.jobNo) {
    order.jobOrderDetails = {...order.jobOrderDetails, jobNo:previous.jobOrderDetails.jobNo};
    return;
  }
  let next = Number.isSafeInteger(store.nextJobNumber) && store.nextJobNumber > 0 ? store.nextJobNumber :
    (store.orders || []).reduce((max, item) => {
      const match = /^JC-(\d+)$/.exec(item.jobOrderDetails?.jobNo || '');
      return Math.max(max, match ? Number(match[1]) : 0);
    }, 0) + 1;
  order.jobOrderDetails = {...order.jobOrderDetails, jobNo:'JC-' + String(next).padStart(6,'0')};
  store.nextJobNumber = next + 1;
}
