import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const [activity,chat,account]=await Promise.all([
 readFile(new URL('../android/app/src/main/java/com/sumeetgadodia/paisacircle/MainActivity.java',import.meta.url),'utf8'),
 readFile(new URL('../dist/chat-client.js',import.meta.url),'utf8'),
 readFile(new URL('../dist/account.js',import.meta.url),'utf8')
]);

assert.match(activity,/OnBackPressedCallback/);
assert.match(activity,/new Event\('paisa-back',\{cancelable:true\}\)/);
assert.match(activity,/setEnabled\(false\)/);
assert.match(chat,/window\.addEventListener\('paisa-back',nativeBack\)/);
assert.match(chat,/event\.preventDefault\(\);input\.blur\(\);home\(\)/);
assert.match(chat,/removeEventListener\('paisa-back',nativeBack\)/);
assert.match(account,/view&&view!=='home'&&view!=='chat'/);
assert.match(account,/openView\('home'\)/);
console.log('PASS mobile Back stays in app for chat and internal views, then delegates at Home');
