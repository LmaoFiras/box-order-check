import { clientRows } from './client-records.mjs';
import { normalizeRole } from './team-policy.mjs';
import { deliveryIso, dubaiDate } from '../src/deliveryDates.mjs';

export function reportPeriod(month='', from='', to='') {
  if (from || to) return deliveryIso(from)===from && deliveryIso(to)===to && from && to && from<=to ? {from,to} : null;
  if (month) return /^(20\d{2}|21\d{2})-(0[1-9]|1[0-2])$/.test(month) ? {month} : null;
  return {};
}
export function inReportPeriod(value, period={}) {
  if (!period.month && !period.from) return true;
  const direct=deliveryIso(value), timestamp=direct ? null : new Date(value);
  const date=direct || (value && Number.isFinite(timestamp.getTime()) ? dubaiDate(timestamp) : '');
  return !!date && (period.month ? date.startsWith(period.month) : date>=period.from && date<=period.to);
}

export function staffPerformance(store, period={}) {
  const clients=clientRows(store), orders=store.orders.filter(order=>order.status!=='Deleted');
  const byId=new Map(orders.map(order=>[order.id,order]));
  return store.users.filter(person=>normalizeRole(person.role)!=='admin').map(person=>{
    const owned=orders.filter(order=>(order.ownerId || order.createdById)===person.id && inReportPeriod(order.createdAt,period));
    const decisions=orders.filter(order=>order.decision?.actorId===person.id && inReportPeriod(order.decision.at,period));
    const added=clients.filter(client=>{
      if (client.introducedById!==person.id) return false;
      const dates=client.orders.map(ref=>byId.get(ref.id)?.createdAt).filter(Boolean).sort();
      return !period.month && !period.from || dates.length>0 && inReportPeriod(dates[0],period);
    });
    return {id:person.id,name:person.name,role:normalizeRole(person.role),active:person.active,orders:owned.length,
      needsReview:owned.filter(o=>['Needs review','Generated'].includes(o.status)).length,
      inProduction:owned.filter(o=>o.status==='In production').length,completed:owned.filter(o=>o.status==='Completed').length,
      clients:added.length,approved:decisions.filter(o=>o.decision.action==='approve').length,
      returned:decisions.filter(o=>o.decision.action==='return').length};
  });
}
