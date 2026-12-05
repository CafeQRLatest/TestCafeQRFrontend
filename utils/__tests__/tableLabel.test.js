import { cubeTableLabel } from '../tableLabel';

describe('cubeTableLabel', () => {
  it.each([
    ['4', 'T4'], ['T4', 'T4'], ['t4', 't4'], ['T4 + T5', 'T4 + T5'], ['4 + 5', '4 + 5'], ['', ''], [null, ''],
  ])('%j -> %j', (input, out) => {
    expect(cubeTableLabel(input)).toBe(out);
  });
});
