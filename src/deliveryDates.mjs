const staffTime = new Intl.DateTimeFormat('en-CA',{ year:'numeric', month:'2-digit', day:'2-digit', timeZone:'Asia/Dubai' });
const monthNames = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
const toIso = (day,month,year) => {
  if (year<2000 || year>2199 || month<1 || month>12 || day<1 || day>31) return '';
  const d=new Date(Date.UTC(year,month-1,day));
  return d.getUTCDate()===day&&d.getUTCMonth()===month-1 ? d.toISOString().slice(0,10):'';
};
export const deliveryIso=value=>{
  if (typeof value!=='string') return '';
  let m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (m) return toIso(+m[3],+m[2],+m[1]);
  m=/^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})$/.exec(value.trim());
  if (m) return toIso(+m[1],+m[2],+m[3]+(m[3].length===2?2000:0));
  m=/^(\d{1,2})[- ]([a-z]{3,9})[- ,]+(\d{4})$/i.exec(value.trim());
  return m ? toIso(+m[1],monthNames.indexOf(m[2].slice(0,3).toLowerCase())+1,+m[3]):'';
};
export function dubaiDate(now = new Date()) {
  const parts = Object.fromEntries(staffTime.formatToParts(now).map(({type,value})=>[type,value]));
  return parts.year+'-'+parts.month+'-'+parts.day;
}
export const orderDueDate = order => deliveryIso(order?.jobOrderDetails?.deliveryDate) || deliveryIso(order?.due);
