// Real-world L2 test sheets. Fill patterns double as the expected answers.
const cycle = (n, seq) => Array.from({ length: n }, (_, i) => seq[i % seq.length]);
const TEJ1O = 'CBDACDCEBBEACDAB'.split('');

export const CARDS = {
  t1: { config: { title: 'T1 Test', questions: 25, choiceSet: 'ABCDE', versions: 2 }, answers: cycle(25, 'ABCDE'), version: 'B' },
  t2: { config: { title: '', questions: 10, choiceSet: 'TF' }, answers: cycle(10, 'TF') },
  t3: { config: { title: 'T3 Test', questions: 50, choiceSet: 'ABCD', versions: 4 }, answers: cycle(50, 'ABCD'), version: 'C' },
  t4: {
    config: { title: 'T4 Test', questions: 100, choiceSet: 'ABCDE' },
    answers: [...cycle(10, 'ABCDE'), ...Array(90).fill(null)],
  },
  t5: { config: { title: 'TEJ1O Programming Quiz', questions: 16, choiceSet: 'ABCDE', versions: 2 }, answers: TEJ1O, version: 'B' },
};
