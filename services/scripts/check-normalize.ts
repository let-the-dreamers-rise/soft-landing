import { normalizeCommand } from '../src/phone/gather.js';
const cases = ['How is my loan?', "How's my loan", 'What are the beds?', 'What are the beats?', 'What are the best?', 'What are the pets?', 'what are the bids', 'and it', 'land it', 'Land act', 'just do', 'ek baat Kah Raha Hun Tujhe', 'what happens if I do nothing', 'confirm', ''];
for (const c of cases) console.log(JSON.stringify(c), '->', JSON.stringify(normalizeCommand(c)));
