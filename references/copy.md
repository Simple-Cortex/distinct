# Route: copy

Finished words for a surface: one-liner, homepage, about, product, email, interface text. `references/voice.md` decides how the brand sounds; this file decides what each surface does and how to check it. Needs a platform. No voice record: draft on labelled assumptions. Output stays `draft` until the owner decides.

## 1. Settle the facts

From the records, list with ids: what it is in plain category words, who it suits, what they do today instead, price, how it works, the worry that stops people, the conditions they would resent finding out later, and customers' own phrases with consent.

- Where sources disagree, or the owner says something may change, don't state it as settled. Ask, or leave `[ask: price from January]`.
- Keep a claim as narrow as its evidence: "in three of our five shops", not "in our shops".
- Count people exactly. One customer is "one woman", ten students are "our last ten", never "some people" or "usually". A customer's story needs the same consent as a quote, even with no name on it. Without consent, use what it taught you as an offer: "Bring your own cup if you like", not "One regular always brings her own cup".
- Don't invent how the service works. Reply addresses, refund rules, who answers at night and what happens to a payment are the usual slips. Leave `[ask: ...]`.
- Guarantees, "number one", countdowns and unconsented quotes stay out even when the owner asks for them. Say why in one line and offer the true version.

## 2. One job per surface

| Surface | Job |
|---|---|
| One-liner | what it is, for whom, the one difference, in a breath |
| First screen | what it is, who for, the price or condition that decides it, one action |
| Rest of the page | the main worry answered where it comes up, how it works, the proof you have, the ask again. Nothing true to say: cut the section |
| About | the real event that started it, who does the work, what they won't do |
| Product | what you get, price, what is not included, who it is not for |
| Email | reason and ask in the first two lines |
| Button | verb plus object |
| Error | what happened, what to do now, whether their work or money is safe. Outcome unknown: say so |
| Empty state | what will appear here, one way to start |

## 3. Tone by the reader's state

Voice holds, tone moves. Deciding or pleased: as playful as the voice allows. Mid-task: the next step. Stuck, worried, or facing money, delay or bad news: the news first, then what you are doing, no jokes. The owner's vocal range grid wins.

## 4. Set the first answer aside

Your first headline is the one every agent gives for this brief. Write it down, then write five more that each start from a different fact, customer phrase or moment. Pick the one a rival could not run. The first may still win, for a stated reason. Clear beats clever: someone who reads only the headline must know what is offered.

## 5. Check

1. **Ledger:** go line by line, buttons and emails included. Beside every sentence with a number, a person, a promise or a step in how the service works, paste the record's own words. If your sentence says more than they do, cut it back to them or leave an `[ask]`.
2. **Rival swap:** put the nearest rival's name on the one-liner, headline, subhead and the first line of each page. If it still fits, rewrite it.
3. **Cold read:** a fresh subagent sees the first screen only and says what it is, who for, what it costs and what to do next. Then it sees the rest and says what surprised it.
4. **Delete:** cut each sentence nobody would miss.

Findings are JUDGED (`references/critique.md`), with no score. Show the owner the open `[ask]` items and up to three before and after lines.

## 6. Record

`record import` one `source` record with `data.type: "copy_deck"`: `items` (`surface`, `text`, `claims` with `source`), `gaps`, `owner_proposals`.

**Example** (fictional, Lumina). Before: "Institutional-grade analytics, without the back office." After: "See when three of your client's funds hold the same ten stocks." The first fits any rival. The second is a job the product does (`claim-overlap`).

Method sources, wording ours: GOV.UK Design System (errors), Mailchimp Content Style Guide (tone by reader state), NN/g (tone and trust); and, through the MIT-licensed summaries in wondelai/skills rather than the books, Dunford's *Obviously Awesome* and Heath and Heath's *Made to Stick*.
