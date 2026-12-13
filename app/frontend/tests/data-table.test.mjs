import assert from 'node:assert/strict';
import { test } from 'vitest';
import { evenWidths } from '@/shared/ui/DataTable';

test('o espaço que sobra reparte-se por igual e a última coluna encosta à direita', () => {
  assert.deepEqual(evenWidths([100, 200, 50], [50, 50, 50], 450), [150, 250, 50]);
});

test('sem espaço, só as colunas mais largas encolhem, até caberem', () => {
  assert.deepEqual(evenWidths([100, 300, 120], [50, 50, 50], 450), [100, 230, 120]);
  assert.deepEqual(evenWidths([100, 300, 200], [50, 50, 50], 400), [100, 150, 150]);
});

test('nenhuma coluna fica abaixo do mínimo: aí a tabela tem scroll', () => {
  assert.deepEqual(evenWidths([100, 300, 200], [100, 90, 200], 400), [100, 100, 200]);
  assert.deepEqual(evenWidths([100, 300, 200], [100, 90, 200], 100), [100, 90, 200]);
});
