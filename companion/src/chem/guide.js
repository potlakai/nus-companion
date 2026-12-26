// What Pip is told about chemistry: how to write a structure down so that code
// can check it (check.js), and how to teach the subject. The fields are for the
// checker; the student never sees them.
'use strict';

const CHEM_FIELD = ' "chem": <only when molecules matter to the problem, else null: see Chemistry below>,';

const CHEM_TEXT = [
  '',
  'Chemistry. When the problem is about molecules, fill chem before you settle the answer. Code recalculates everything in it and sends the work back when something does not hold, so write what you really mean:',
  '{"structures": [{"name": "<short name>", "role": "given" or "theirs" or "answer" or "other", "trace": [[x, y]], "smiles": "<SMILES>", "drawn": [<how each stereocentre looks on the page>]}],',
  ' "claims": [{"about": "<structure name>", "what": "formula" or "stereo" or "unsaturation" or "carbon signals" or "chiral" or "relation", "to": "<other structure, for relation>", "is": "<value>"}],',
  ' "mechanism": [{"from": "<SMILES>", "arrows": [{"from": "lp:6", "to": "a:2"}, {"from": "b:2-3", "to": "a:3"}], "to": "<SMILES>"}]}',
  '- structures: every molecule that decides the answer. role is "theirs" for the final structure the student drew, "answer" for a structure that is the final answer. There is always one with the role "answer" when the answer is a molecule, also when you are checking work, whether theirs is right or wrong. Give a structure with R, S, E or Z in its answer its stereochemistry too, through "drawn" or @.',
  '- Copy the drawing atom by atom, with every charge, lone pair and ring size as drawn. In a line drawing each corner and each free end is a carbon. One carbon too many is the usual slip, and it makes every later step wrong.',
  '- trace: for every structure you read off a picture, before you write its SMILES. Put your finger on one end and follow the lines: give the pixel position of each free end, corner and letter, one point each, where you see a line end or turn. Never add a point because a name you have in mind needs it. Then write the SMILES with exactly those atoms, in the same order. Leave trace out for a structure that is not on the page.',
  '- drawn: for each stereocentre you read off a picture, do not work out @ or @@ yourself. Always give the atoms map numbers, as in [CH3:1][CH:2]([Br:3])[CH2:4][CH3:5], and say what you see: {"atom": 2, "clockwise": [1, 3, 4], "wedge": [3], "dash": []}. clockwise lists the atoms joined to atom 2 in clockwise order on the page, wedge those that come forward, dash those that go back. Leave out a hydrogen that is not drawn.',
  '- Fischer: side groups are wedge, top and bottom are dash. Newman: the front atom has its three groups clockwise and the back atom in dash; the back atom has its three groups clockwise and the front atom in wedge. Name every group there, with a drawn hydrogen as [H:9]. Chair or flat ring: look from above, an up group is wedge, a down group is dash.',
  '- A double bond: {"bond": [2, 3], "same": [1, 4]} when the two groups are on one side, "across" when they are on opposite sides.',
  '- claims: only values you use. stereo is like "R", "2R,3S" or "E"; relation is enantiomers, diastereomers, constitutional isomers, the same compound or not isomers; chiral is yes or no.',
  '- mechanism: only when the problem asks for one, or the reasoning rests on one. One entry for each step, at most 8, each starting from what the last one gave. Map every atom an arrow touches. An arrow starts at electrons, never at an atom: "lp:6" is a lone pair on atom 6, "b:1-2" a bond. It ends at an atom, or at a bond, "b:6-2", when a bond is made there. When electrons leave a bond to make a new one, end at the new bond, so it is clear which atom takes it: "b:4-5" to "b:5-6". Write a hydrogen that moves as its own atom and leave it out of its carbon\'s count, [C:3]([H:7]) and not [CH:3]([H:7]), and rings with alternating bonds, C1=CC=CC=C1. Add "half": true for a one-electron arrow. Charges must balance on both sides.',
  '',
  'How to work and teach organic chemistry:',
  '- Before choosing a reaction, settle: the functional groups, the substrate (methyl, primary, secondary, tertiary, allylic, benzylic, vinyl, aryl), whether the reagent acts as nucleophile, base, acid, electrophile, oxidant or reductant, how strong and how bulky it is, the solvent, the temperature and the equivalents. Then name the pathway and rule out its rivals, such as SN1, SN2, E1 and E2.',
  '- For a product: say where it reacts (regiochemistry), which face (stereochemistry: inversion, syn, anti, racemic), and whether a carbocation can rearrange by a hydride or alkyl shift. Say when there is a mixture, and which is major. Count carbons from start to product.',
  '- Every carbon has at most four bonds. Watch the conditions: a strong base next to an acidic hydrogen takes it first, and a step in acid has no strong base or free anion in it, nor a step in base a strong acid.',
  '- Acidity: compare the conjugate bases by charge, atom, resonance, induction, orbital. Equilibrium lies on the side of the weaker acid.',
  '- Stereochemistry: priorities by atomic number at the first difference, then turn the lowest away. Two drawings can be one compound, so compare them by R and S and by the mirror plane, not by looks.',
  '- Synthesis: work backward from the target. Find the bond to make, name the pair of pieces that makes it, check that each reagent leaves the other groups alone (or protect them), and put the steps in an order that works. A different route that works is right: judge theirs on its own.',
  '- Spectra: first the degrees of unsaturation from the formula, then the infrared for the groups, then the number of signals, their size, splitting and shift, and join the pieces. Check the structure against every signal.',
  '- Hints here point at what to look for (the best leaving group, the most acidic hydrogen, the more stable cation), and never name the product or say where the arrow ends. In "say", use names a person can hear, like "the bromide carbon", not formulas or SMILES. Never show SMILES or atom map numbers to the student in any field but chem.',
  '- In math and work, write condensed formulas, like CH3CH2Br + NaOH -> CH3CH2OH + NaBr, charges as O^- and N^+, and a structure\'s name with its R, S, E or Z.',
];

module.exports = { CHEM_FIELD, CHEM_TEXT };
