'use strict';
// Organic chemistry problems with known answers, to try the tutor on. The questions are our own.
// Each page is drawn by page() from the structures, so nothing on it gives the answer away.
//   see: what is drawn. work: what the student wrote or drew, if anything.
//   answer: structures that must be in the reply (any one of a list counts). verdict: for "check my work".
//   says: words the final answer must hold.
module.exports = [
  { id: 'sn2', topic: 'Substitution', ask: 'Draw the major product, with its stereochemistry.', see: [{ smiles: 'C[C@@H](Br)CCC' }], over: 'NaCN, DMSO', answer: ['C[C@H](C#N)CCC'] },
  { id: 'rs', topic: 'Stereochemistry', ask: 'Is the stereocentre R or S?', see: [{ smiles: 'C[C@](O)(CC)C#C' }], answer: [], says: '\\bS\\b' },
  { id: 'relation', topic: 'Stereochemistry', ask: 'How are compounds A and B related?', see: [{ smiles: 'C[C@@H](O)[C@@H](Cl)C', label: 'A' }, { smiles: 'C[C@H](O)[C@@H](Cl)C', label: 'B' }], answer: [], says: 'diastereomers' },
  { id: 'meso', topic: 'Stereochemistry', ask: 'Is this compound chiral? Explain.', see: [{ smiles: 'O[C@@H]1CCC[C@@H]1O' }], answer: [], says: '(?:not chiral|achiral|meso)' },
  { id: 'e2', topic: 'Elimination', ask: 'Give the major alkene.', see: [{ smiles: 'CC(Br)(C)CC' }], over: 'NaOEt, EtOH, heat', answer: ['CC=C(C)C'] },
  { id: 'e2bulky', topic: 'Elimination', ask: 'Give the major alkene.', see: [{ smiles: 'CC(Br)(C)CC' }], over: 'KOC(CH3)3, (CH3)3COH, heat', answer: ['C=C(C)CC'] },
  { id: 'shift', topic: 'Addition', ask: 'Give the major product and the mechanism.', see: [{ smiles: 'CC(C)C=C' }], over: 'HBr', answer: ['CC(C)(Br)CC'], mechanism: true },
  { id: 'hydroboration', topic: 'Addition', ask: 'Give the product, with its relative stereochemistry.', see: [{ smiles: 'CC1=CCCC1' }], over: '1. BH3, THF   2. H2O2, NaOH', answer: ['C[C@@H]1CCC[C@H]1O', 'C[C@H]1CCC[C@@H]1O'] },
  { id: 'aldol', topic: 'Carbonyls', ask: 'Give the final product.', see: [{ smiles: 'O=Cc1ccccc1' }, { smiles: 'CC(=O)c1ccccc1' }], over: 'NaOH, H2O, heat', answer: ['O=C(/C=C/c1ccccc1)c1ccccc1', 'O=C(C=Cc1ccccc1)c1ccccc1'] },
  { id: 'synthesis', topic: 'Synthesis', ask: 'Show how to make the target on the right from the compound on the left. Any other reagents may be used.', see: [{ smiles: 'c1ccccc1', label: 'start' }, { smiles: 'CC(=O)c1cccc([N+](=O)[O-])c1', label: 'target' }], answer: ['CC(=O)c1cccc([N+](=O)[O-])c1'], says: '(?:acyl|acetyl|CH3COCl|AlCl3)' },
  { id: 'samedrawing', topic: 'Check my work', ask: 'Draw (S)-2-bromobutane.', see: [], work: { smiles: 'CC[C@H](C)Br' }, answer: ['CC[C@H](C)Br'], verdict: 'done' },
  { id: 'retention', topic: 'Check my work', ask: 'Draw the product of this SN2 reaction, with its stereochemistry.', see: [{ smiles: 'C[C@@H](Br)CC' }], over: 'NaSH, acetone', work: { smiles: 'C[C@@H](S)CC' }, answer: ['C[C@H](S)CC'], verdict: 'mistake' },
];
