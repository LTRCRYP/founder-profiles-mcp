// Unit tests for the keyword analysis. All sentences are written for the tests.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectThemes, extractFacts, plainText, resolveTheme, sentences, stem, THEMES, tokenize } from '../src/analysis.js';

const themesOf = (sentence) => [...detectThemes([sentence]).keys()];

const SHOULD_MATCH = {
  immigration: ['Her parents were immigrants from Poland.', 'At nine he moved with his brother to the United States.', 'My family emigrated when I was six.', 'They fled the country after the revolution.'],
  parent_loss: ['He was adopted by a machinist and his wife.', 'Her father died when she was eleven.', 'I lost my dad at fourteen.', 'The boy was put up for adoption at birth.'],
  single_parent: ['His parents divorced when he was five.', 'She was raised by her grandmother in a two-room flat.', 'My father left when I was a baby.'],
  modest_means: ['The family could not afford a telephone.', 'He grew up poor in a mill town.', 'She attended on a full scholarship.', 'They were a working-class family.'],
  affluent: ['He grew up in an affluent suburb and attended a private school.'],
  technical_parent: ['His father, a chemical engineer, worked at a refinery.', 'My mom is a physicist.'],
  business_family: ['Her mother ran a small restaurant near the station.', 'He grew up above the family shop.'],
  rural: ['She grew up on a dairy farm two hours from the nearest city.'],
  early_computing: ['He taught himself to program at twelve.', 'The school bought an Apple II, and he wrote games in BASIC.', 'I started coding when I was ten.'],
  gifted: ['She skipped two grades.', 'He won a medal at the mathematics olympiad.', 'He graduated at sixteen.'],
  outsider: ['He was bullied relentlessly by older boys.', 'I never really fit in, a loner by temperament.'],
  dropout: ['He dropped out after one semester.', 'She left Stanford to start the company.', 'I never finished college.'],
  elite_university: ['He earned a master\'s degree at Stanford.', 'She studied physics at MIT.'],
  doctorate: ['He abandoned his PhD in the second year.', 'Her doctoral work was on protein folding.'],
  menial_jobs: ['He worked as a dishwasher and busboy.', 'I worked the night shift at a gas station.', 'At twelve he was apprenticed to a printer.'],
  young_hustle: ['At school he sold sweets to classmates at a markup.', 'She started her first business at fourteen.'],
  serial_founder: ['His first company made accounting software.', 'A serial entrepreneur, she had already sold two firms.'],
  setback: ['The firm went bankrupt in its second year.', 'He was fired by the board.', 'My first startup failed.'],
  corporate_apprenticeship: ['He worked at Intel for three years.', 'She interned at Goldman Sachs.'],
  finance: ['He spent five years at a hedge fund.'],
  military: ['He served two years in the army.', 'After national service he returned to school.', 'She was an officer in the IDF.'],
  spiritual: ['He spent months at an ashram.', 'She was raised in a devout household.'],
  athlete: ['He was a nationally ranked swimmer.', 'She rowed on the varsity crew.'],
  reader: ['He read science fiction obsessively.', 'She worked through the encyclopedia volume by volume.'],
  hacker_gamer: ['He built a blue box to make free calls.', 'They spent nights playing video games.'],
  mentor: ['A teacher who believed in him changed everything.', 'An older engineer became his mentor.'],
  cofounder_bond: ['He met his co-founder in a college dorm.', 'Two classmates would become her co-founders.'],
  health: ['He was diagnosed with dyslexia at eight.', 'She was hospitalised for most of that year.'],
};

test('every theme recognises ordinary phrasings of it, in third and first person', () => {
  assert.deepEqual(Object.keys(SHOULD_MATCH).sort(), THEMES.map((t) => t.id).sort(), 'every theme needs examples');
  for (const [id, examples] of Object.entries(SHOULD_MATCH)) {
    for (const sentence of examples) assert.ok(themesOf(sentence).includes(id), `${id} missed: ${sentence}`);
  }
});

test('themes do not fire on look-alike wording', () => {
  const cases = [
    ['parent_loss', 'The industry adopted the standard within two years.'],
    ['parent_loss', 'He adopted a stricter schedule.'],
    ['health', 'The family lost its savings in the Great Depression.'],
    ['health', 'Rivals turned a blind eye to the new market.'],
    ['military', 'A Vietnam veteran who worked as the handyman let him tag along.'],
    ['immigration', 'She moved to California after graduating.'],
    ['setback', 'The second prototype failed its first test.'],
    ['gifted', 'He hired a gifted engineer from a rival firm.'],
    ['affluent', 'She inherited her mother\'s stubbornness.'],
    ['reader', 'He walked past the library every morning.'],
    ['dropout', 'Sales dropped sharply that winter.'],
    ['elite_university', 'The office was on Cambridge Street.'],
  ];
  for (const [id, sentence] of cases) assert.ok(!themesOf(sentence).includes(id), `${id} wrongly fired on: ${sentence}`);
});

test('evidence is the matching sentence, with its paragraph number', () => {
  const found = detectThemes(['Opening paragraph about nothing in particular.', 'He liked maps. He dropped out in his second year. He kept the maps.']);
  assert.deepEqual(found.get('dropout'), [{ p: 1, snippet: 'He dropped out in his second year.' }]);
});

test('facts: birth year and place, founding year, age at founding', () => {
  const facts = (first, founded) => extractFacts({ name: first.match(/(\w+ Quill)/)?.[1], founded, paragraphs: [first] });
  assert.deepEqual(facts('Ada Quill was born on March 9, 1961, in Porto, Portugal, though the family soon moved inland.[1]', 'June 2, 1991'), { birthYear: 1961, birthPlace: 'Porto, Portugal', foundedYear: 1991, ageAtFounding: 30 });
  assert.deepEqual(facts('Ben Quill was born in Halifax on July 2, 1950.[1] He was adopted.', 'May 1, 1971'), { birthYear: 1950, birthPlace: 'Halifax', foundedYear: 1971, ageAtFounding: 21 });
  assert.deepEqual(facts('Born in March 1901 near Stoke-on-Trent, Cy Quill left school at twelve.', '1929'), { birthYear: 1901, birthPlace: 'Stoke-on-Trent', foundedYear: 1929, ageAtFounding: 28 });
  assert.deepEqual(facts('Nothing here mentions the beginning.', null), { birthYear: null, birthPlace: null, foundedYear: null, ageAtFounding: null });
});

test('text helpers', () => {
  assert.equal(plainText('He left.[3] See [the paper](https://x.example/p) for more.[12]'), 'He left. See the paper for more.');
  assert.deepEqual(sentences('He left. "I was done," he said. Then came 1999.'), ['He left.', '"I was done," he said.', 'Then came 1999.']);
  assert.equal(stem('washing'), stem('washed'));
  assert.equal(stem('moved'), stem('move'));
  assert.equal(stem('dropped'), stem('drop'));
  assert.equal(stem('companies'), stem('company'));
  assert.deepEqual(tokenize('The Études of São Paulo'), ['etud', 'sao', 'paulo']);
  assert.equal(resolveTheme('lost a parent').id, 'parent_loss');
  assert.equal(resolveTheme('dropout').id, 'dropout');
  assert.equal(resolveTheme('nonsense words'), null);
});
