import test from 'node:test';
import assert from 'node:assert/strict';
import { assignLegacyUsernames, findAccount, identityKey, validAccountName } from '../server/account-identity.mjs';

test('full names and usernames sign in without case or whitespace sensitivity',()=>{
  const users=assignLegacyUsernames([{id:'a',name:'Amina Ali',username:'amina'},{id:'b',name:'Saeed Khan',email:'saeed@example.test'}]);
  assert.equal(findAccount(users,' AMINA '),users[0]);
  assert.equal(findAccount(users,' Amina   Ali '),users[0]);
  assert.equal(findAccount(users,'saeed khan'),users[1]);
  assert.equal(findAccount(users,'SAEED@example.test'),users[1]);
  assert.equal(identityKey('  Saeed   Khan '),'saeed khan');
  assert.equal(validAccountName('saeed@example.test'),false);
});

test('legacy duplicate names receive stable unique usernames',()=>{
  const users=assignLegacyUsernames([{id:'a',name:'Sam Lee'},{id:'b',name:'Sam Lee'},{id:'c',name:'Sam Lee',username:'sam-3'}]);
  assert.deepEqual(users.map(user=>user.username),['Sam Lee','Sam Lee (2)','sam-3']);
  assert.equal(findAccount(users,'sam lee (2)'),users[1]);
  assert.deepEqual(assignLegacyUsernames(users).map(user=>user.username),['Sam Lee','Sam Lee (2)','sam-3']);
});
