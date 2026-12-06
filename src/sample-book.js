/**
 * The starter book every library begins with.
 *
 * Highlights are stored as character offsets into each page's text, so the
 * text of these pages must not change once released: edits would shift
 * readers' existing highlights. Blocks are joined without whitespace so the
 * markup below can be laid out for reading without adding text.
 */

export const SAMPLE_BOOK_ID = 'sample';

export const SAMPLE_PAGES = [
  [
    '<div class="chapter-number">01 / THE HUMAN SIDE OF CODE</div>',
    '<h1>Code is a conversation<br>with your future self.</h1>',
    '<p class="intro">A short, original reading sample.<br>Try selecting a word, or keep a sentence that resonates.</p>',
    '<p>Software is read far more often than it is written. Every name, every boundary, and every small decision leaves a clue for the next person who needs to understand it. That person is often you, six months from now.</p>',
    '<p>Readable code reduces the distance between an intention and its expression. It lets a reader spend less energy decoding the mechanics and more energy thinking about the problem.</p>',
    '<h2>Make the intention visible</h2>',
    '<p>Consider a function that checks whether a customer can place an order. A name like <em>check</em> tells us very little. A name like <em>canPlaceOrder</em> makes a promise: this function answers a question.</p>',
    '<pre>function canPlaceOrder(customer) {\n  return customer.isActive\n    && customer.balance >= 0;\n}</pre>',
    '<p>The goal is not to make every line short. The goal is to make the next thought easy to follow.</p>',
  ],
  [
    '<div class="chapter-number">02 / SMALL, USEFUL BOUNDARIES</div>',
    '<h1>Keep related ideas<br>close together.</h1>',
    '<p>A useful abstraction hides a detail while preserving the information a reader needs. It creates a boundary around one idea.</p>',
    '<p>When two pieces of code change for the same reason, keeping them together can make a system easier to maintain. When they change for different reasons, separating them can reduce accidental coupling.</p>',
    '<h2>Start with the concrete</h2>',
    '<p>Before introducing a general solution, write one clear example. Then write a second. The similarities will reveal which parts deserve a shared name and which differences matter.</p>',
    '<pre>const subtotal = price * quantity;\nconst total = subtotal + shipping;</pre>',
    '<p>These two lines make the calculation visible. A larger abstraction would only help if it gave the reader a more useful idea to think with.</p>',
    '<h2>A question to carry forward</h2>',
    '<p>What is one place in your code where a better name would save someone a minute of confusion?</p>',
  ],
  [
    '<div class="chapter-number">03 / LEAVE A TRAIL</div>',
    '<h1>Understanding grows<br>one idea at a time.</h1>',
    '<p>Technical reading is not a race through pages. Sometimes one paragraph changes the way you approach an entire system. Sometimes a page needs a second visit.</p>',
    '<p>Keep a small trail of what you understood. A sentence in your own words can be more useful than a dozen highlights.</p>',
    '<h2>Try a tiny experiment</h2>',
    '<p>Choose one function you wrote recently. Read it as if it belonged to someone else. Rename one variable, clarify one condition, or remove one unnecessary layer.</p>',
    '<p>Then explain why the change helps. That explanation turns a reading session into practical knowledge.</p>',
    '<h2>You made room for an idea.</h2>',
    '<p>Add your own book when you are ready. Your place, highlights, notes, and saved words will remain in this browser.</p>',
  ],
].map(blocks => blocks.join(''));

export function createSampleBook() {
  return {
    id: SAMPLE_BOOK_ID,
    title: 'The craft of readable code',
    kind: 'sample',
    page: 1,
    total: SAMPLE_PAGES.length,
    notes: [],
    words: [],
  };
}
