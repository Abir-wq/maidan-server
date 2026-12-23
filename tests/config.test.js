import test from 'node:test';
import assert from 'node:assert/strict';

process.env.JWT_SECRET ??= 'test-secret';
const { cleanMongoUri } = await import('../src/config.js');
const uri = 'mongodb+srv://user:pass@cluster.example.net/maidan?retryWrites=true';

test('a pasted database address is cleaned of stray characters', () => {
  for (const pasted of [uri, ` ${uri}\n`, `"${uri}"`, `\\${uri}`, `// ${uri}`, `MONGODB_URI=${uri}\nJWT_SECRET=x`]) {
    assert.equal(cleanMongoUri(pasted), uri);
  }
});

test('text that is not a database address is refused', () => {
  assert.equal(cleanMongoUri('//cluster.example.net'), undefined);
  assert.equal(cleanMongoUri(undefined), undefined);
});
