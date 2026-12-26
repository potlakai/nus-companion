'use strict';
// Sorts what Pip knows into the groups the Settings page shows, and turns a
// label out of another assistant ("study_preference: You want ...") into words.
//
// Worked out each time the list is shown, never written to disk, so notes
// imported before this existed are sorted too. Pure.
const GROUPS = [
  { id: 'about', title: 'About you' },
  { id: 'classes', title: 'School and classes' },
  { id: 'study', title: 'How you study' },
  { id: 'talk', title: 'How Pip should talk to you' },
  { id: 'people', title: 'People' },
  { id: 'projects', title: 'Projects and goals' },
  { id: 'tools', title: 'Apps and tools' },
  { id: 'interests', title: 'Interests' },
  { id: 'other', title: 'Other notes' },
  { id: 'private', title: 'Private' },
];
const SCHOOL_KEYS = new Set(['school', 'major', 'year']);
const GROUP_WORDS = Object.fromEntries([
  ['study', 'study studying learning learn explanation explanations tutoring homework notes'],
  ['talk', 'communication response responses reply replies answer answers writing tone style format formatting feedback instruction instructions'],
  ['classes', 'course courses class classes coursework professor professors instructor teacher exam exams test tests midterm final finals assignment assignments semester term schedule academic academics gpa grade grades minor club clubs school'],
  ['people', 'person people friend friends roommate roommates family mother father mom dad parent parents sister brother sibling siblings partner advisor mentor boss coworker coworkers relationship contact contacts pet pets'],
  ['projects', 'project projects goal goals plan plans research startup deadline deadlines internship career work job'],
  ['tools', 'tool tools app apps software device devices computer laptop phone language languages technology tech setup'],
  ['interests', 'interest interests hobby hobbies sport sports music game games gaming food favorite favorites favourite favourites travel movies books'],
  ['about', 'name nickname age location hometown birthday pronouns background personal bio identity address timezone'],
].flatMap(([id, words]) => words.split(' ').map((w) => [w, id])));
// Labels that say no more than their group's title does, so the row leaves them out.
const PLAIN = new Set(['study', 'studying', 'learning', 'communication', 'response', 'answer', 'writing', 'course', 'courses', 'class', 'classes', 'person', 'people',
  'project', 'projects', 'goal', 'goals', 'tool', 'tools', 'app', 'apps', 'interest', 'interests', 'hobby', 'hobbies', 'personal', 'background',
  'note', 'notes', 'fact', 'facts', 'other', 'misc', 'general', 'memory', 'preference', 'preferences']);
const FILLER = new Set(['preference', 'preferences', 'style', 'info', 'information', 'detail', 'details', 'my', 'the', 'current', 'ongoing', 'important', 'user', 'how', 'i', 'to', 'and', 'be', 'helped', 'like']);
// A note with no label goes in a group only when it plainly names a class.
const COURSE_RE = /\b[A-Z]{2,8} ?\d{3,4}[A-Z]?\b/;
const CLASS_RE = /\b(?:professor|prof\.|midterm|syllabus)(?=\s|$|[.,;:!?])/i;

// "study_preference: You want ..." -> { label: 'study preference', text: 'You want ...' }.
// A sentence, a web address or a time ("Class is at 3:30") is not a label.
function splitLabel(value) {
  const m = /^([A-Za-z][A-Za-z_\- ]{1,39}):\s+(\S.*)$/s.exec(String(value || ''));
  const label = m ? m[1].replace(/[_\s]+/g, ' ').trim() : '';
  if (!label || label.split(' ').length > 5) return { label: '', text: String(value || '') };
  return { label, text: m[2] };
}
function wordsOf(label) { return label.toLowerCase().split(/[^a-z]+/).filter(Boolean); }
function groupOfLabel(label) {
  const words = wordsOf(label);
  // The first word that names a group decides: "study preference" is about studying.
  for (const w of words) if (GROUP_WORDS[w]) return GROUP_WORDS[w];
  return 'other';
}
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// One saved fact -> { group, label, text }: the label is '' when the group says it already.
function placeFact(key, value, keyLabel) {
  if (key !== 'note') return { group: SCHOOL_KEYS.has(key) ? 'classes' : 'about', label: keyLabel || key, text: value };
  const { label, text } = splitLabel(value);
  if (!label) return { group: COURSE_RE.test(text) || CLASS_RE.test(text) ? 'classes' : 'other', label: '', text: capital(text) };
  const left = wordsOf(label).filter((w) => !FILLER.has(w));
  const said = left.every((w) => PLAIN.has(w));
  return { group: groupOfLabel(label), label: said ? '' : capital(label), text: said ? capital(text) : text };
}

module.exports = { GROUPS, splitLabel, placeFact };
