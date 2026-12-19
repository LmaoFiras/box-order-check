// Full names are the default sign-in identifiers. Existing duplicate names receive
// stable, distinct usernames when the store is read and saved on the next change.
export const identityKey = value => typeof value === 'string'
  ? value.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase() : '';
export const validAccountName = value => typeof value === 'string' && value.trim().length > 0 &&
  value.trim().length <= 100 && !/[\u0000-\u001f\u007f@]/.test(value);
export const displayIdentity = value => value.trim().replace(/\s+/g,' ');

export function assignLegacyUsernames(users) {
  const used=new Set(), pending=[];
  for (const user of users) {
    if (validAccountName(user.username) && !used.has(identityKey(user.username))) {
      user.username=displayIdentity(user.username); used.add(identityKey(user.username));
    } else pending.push(user);
  }
  for (const user of pending) {
    const base=validAccountName(user.name) ? displayIdentity(user.name) : 'Employee '+String(user.id).slice(0,8);
    let username=base, suffix=2;
    while (used.has(identityKey(username))) {
      const ending=' ('+suffix+')'; suffix++; username=base.slice(0,100-ending.length)+ending;
    }
    user.username=username; used.add(identityKey(username));
  }
  return users;
}

export function findAccount(users, identifier) {
  const key=identityKey(identifier);
  if (!key) return undefined;
  // Email remains a sign-in alias for existing accounts.
  const byUsername=users.find(user=>identityKey(user.username)===key);
  if (byUsername) return byUsername;
  if (key.includes('@')) return users.find(user=>identityKey(user.email)===key);
  const byName=users.filter(user=>identityKey(user.name)===key);
  return byName.length===1 ? byName[0] : undefined;
}
