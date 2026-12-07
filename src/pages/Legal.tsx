import type { ReactElement, ReactNode } from 'react';
import { SUPPORT_URL } from '../lib/support';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import type { LegalInfo } from '../lib/types';

/*
 * Terms of Service, Privacy Policy, Disclaimer and Cookie notice.
 * Written for users in the US and the EU/EEA/UK. They are a strong starting
 * point, not a substitute for advice from a lawyer in your jurisdiction.
 */

function who(l: LegalInfo) {
  return l.publisherName ? `${l.publisherName} ("we", "us", "our")` : 'the operator of Card Shop HQ ("we", "us", "our")';
}
function contact(l: LegalInfo) {
  return l.contactEmail
    ? <>email <a href={`mailto:${l.contactEmail}`}>{l.contactEmail}</a></>
    : <>use the <b>Privacy &amp; data</b> section of your Account page (or the contact details published on this website)</>;
}
const law = (l: LegalInfo) => l.jurisdiction || 'the state in the United States where we are established';

const H = ({ children }: { children: ReactNode }) => <h2 className="mb-2 mt-8 text-xl font-black">{children}</h2>;

export function Terms({ l }: { l: LegalInfo }) {
  return (
    <>
      <h1 className="text-3xl font-black">Terms of Service</h1>
      <p className="muted">Version {l.termsVersion}. These Terms are an agreement between you and {who(l)}.</p>
      <p className="mt-4 rounded-2xl bg-amber-50 p-4 font-semibold text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
        In short: {l.appName} is a free record-keeping tool provided "as is". You are responsible for your own business, prices, taxes and
        decisions. We are not responsible for losses, and our total liability is limited. Please read the whole agreement.
      </p>

      <H>1. Who can use {l.appName}</H>
      <ul>
        <li>You must be at least <b>18</b> to create an account that owns a shop.</li>
        <li>People aged <b>13 to 17</b> may use {l.appName} only as a member of a shop whose adult owner has confirmed being their parent or legal guardian. The parent or guardian accepts these Terms on the teen's behalf and is responsible for the teen's use.</li>
        <li><b>Children under 13 may not use {l.appName}</b>. If we learn that a child under 13 has given us personal information, we will delete it.</li>
        <li>You must give accurate information (including your age) and keep your Google account secure. You are responsible for everything done through your account.</li>
      </ul>

      <H>2. What {l.appName} does</H>
      <p>{l.appName} helps you record inventory, purchases, sales, fees, expenses and similar business information, and offers optional tools such as card look-ups, market price references and AI-assisted card recognition. We may change, suspend or stop any part of the service at any time.</p>

      <H>3. Shops and teams</H>
      <ul>
        <li>The person who creates a shop is its <b>owner</b> and controls it. Owners and managers may invite others and assign roles (manager, helper, viewer). Owners are responsible for who they give access to and for the actions of their team.</li>
        <li>By inviting a person under 18 and confirming guardianship, the owner confirms they are that person's parent or legal guardian and consents to their use.</li>
        <li>An owner may delete a shop, which permanently deletes its data for everyone in it.</li>
      </ul>

      <H>4. Your content and data</H>
      <p>You keep all rights to the information and photos you add ("Your Content"). You give us a limited licence to store, process and display Your Content only to provide the service to you and your team, including sending card photos to our AI provider when you ask the app to identify a card using shop credits. You promise you have the right to upload Your Content and that it does not break any law or anyone else's rights. You can download or delete your data at any time (see our Privacy Policy).</p>
      <p><b>Shop pages.</b> If a shop owner or manager turns on the shop's public page, anything they put on it (shop name, picture, text, links, show times and featured cards with their first photo and price) can be seen by anyone, and may be listed on our Discover page if they choose. The shop is responsible for what it publishes. Don't publish anyone's full name, school, address or contact details, and don't publish a child's personal information. You can hide the page at any time. A shop page doesn't let visitors contact or pay you through {l.appName}; any sale happens on the marketplace you link to.</p>

      <H>5. Acceptable use</H>
      <p>Do not: break the law or help anyone else do so; sell counterfeit, stolen or prohibited goods; upload content that is unlawful, infringing, hateful or harmful; attempt to access other people's shops or data; probe, overload, reverse engineer or disrupt the service; or use automated means to scrape it. We may suspend or remove accounts that break these rules.</p>

      <H>6. Marketplaces and other services</H>
      <p>{l.appName} is <b>not affiliated with, endorsed by or sponsored by</b> Whatnot, eBay, TCGplayer, Cardmarket, PriceCharting, TCGdex, Google, Anthropic, Nintendo, The Pokémon Company, Creatures Inc. or GAME FREAK inc. All trademarks belong to their owners. You must follow the rules of every marketplace you sell on, including their minimum age requirements (for example, many marketplaces require sellers to be 18 or older). Links to other websites are provided for convenience only; we are not responsible for them. The deal finder shows listings from public search results on other marketplaces. We don't check the sellers or the items, prices can change at any moment, and any purchase is between you and that seller under that marketplace's rules.</p>

      <H>7. Prices, AI and calculations are estimates</H>
      <p>Market prices come from third-party sources and may be wrong, incomplete or out of date. Fee rules are defaults you must check against each platform's current fees. AI card recognition can make mistakes. Profit, cost, tax-related and other figures are calculated from the information you enter and are <b>estimates only</b>. Always check important numbers yourself before you buy, sell or file anything.</p>

      <H>8. No professional advice</H>
      <p>Nothing in {l.appName} is financial, investment, tax, accounting or legal advice. Trading cards can lose value. You are solely responsible for your buying, selling and pricing decisions and for your own taxes, licences and record-keeping obligations. Talk to a qualified professional where appropriate.</p>

      <H>9. Fees</H>
      <p>{l.appName} is free to use. AI card recognition can be paid for in one of two ways:</p>
      <ul>
        <li><b>Shop credits.</b> A shop can buy AI credits from us. The price of each pack and how many credits each action uses are shown in Settings → AI before you ask for a pack, and nothing is charged until we confirm payment with the shop owner. Credits are used when an AI reading finds cards; failed readings and photos with no cards are given back. Credits belong to the shop, can't be transferred or exchanged for cash, and are lost if the shop is deleted. Where the law gives you a right to a refund, that right is not affected. New shop owners may get a small number of free credits once.</li>
        <li><b>Your own AI.</b> You can connect your own account with an AI company (such as Anthropic, OpenAI, Google or OpenRouter). That company charges you directly under its own terms, and you are responsible for those costs. These accounts must belong to an adult: if you are under 18, a parent or guardian must connect their own account for you.</li>
      </ul>
      <p>If we introduce other paid plans, we will tell you in advance and you will not be charged without agreeing.</p>

      <H>10. Disclaimer of warranties</H>
      <p className="uppercase">To the fullest extent permitted by law, the service is provided "as is" and "as available", without warranties of any kind, express or implied, including warranties of merchantability, fitness for a particular purpose, accuracy, availability and non-infringement. We do not warrant that the service will be uninterrupted, secure, error-free or that data will never be lost. You are responsible for keeping your own backups (use the download buttons in the app).</p>

      <H>11. Limitation of liability</H>
      <p className="uppercase">To the fullest extent permitted by law, we and our affiliates, contributors and suppliers will not be liable for any indirect, incidental, special, consequential, exemplary or punitive damages, or for any loss of profits, revenue, sales, inventory, goodwill or data, arising out of or related to the service, even if advised of the possibility. Our total liability for all claims relating to the service is limited to the greater of (a) the amount you paid us for the service in the 12 months before the claim, or (b) US $50 (or €50).</p>
      <p>Some places do not allow certain limits on liability. In those places these limits apply only as far as the law allows. Nothing in these Terms limits liability for death or personal injury caused by negligence, for fraud, or any other liability that cannot be limited by law. If you are a consumer in the EU, EEA or UK, you keep all rights you have under the mandatory consumer laws of your country.</p>

      <H>12. Indemnity</H>
      <p>To the extent permitted by law, you agree to defend, indemnify and hold us harmless from claims, losses and expenses (including reasonable legal fees) arising from Your Content, your use of the service, your sales and dealings with others, or your breach of these Terms or of any law.</p>

      <H>13. Ending your use</H>
      <p>You may stop using {l.appName} and delete your account at any time from the Account page. We may suspend or end your access if you break these Terms, if required by law, or if we stop offering the service; where reasonable we will give you notice and a chance to download your data. Sections 6–8, 10–12 and 14–16 continue after termination.</p>

      <H>14. Changes to these Terms</H>
      <p>We may update these Terms. If a change is material, we will ask you to review and accept the new version in the app before you continue. If you do not agree, stop using the service and delete your account.</p>

      <H>15. Governing law and disputes</H>
      <p>These Terms are governed by the laws of {law(l)}, without regard to conflict-of-law rules, and disputes will be decided by its courts, unless the law of your country requires otherwise. If you live in the EU, EEA or UK, you may also bring proceedings in your own country and you keep the protection of its mandatory laws. Before filing any claim, please contact us so we can try to resolve it informally.</p>

      <H>16. General</H>
      <p>If any part of these Terms is found unenforceable, the rest stays in effect. Not enforcing a right is not a waiver. You may not transfer these Terms; we may transfer them in connection with a reorganisation or sale of the service. These Terms, the Privacy Policy and the Disclaimer are the entire agreement between you and us about {l.appName}.</p>

      <H>17. Contact</H>
      <p>Questions? To reach us, {contact(l)}.</p>
    </>
  );
}

export function Privacy({ l }: { l: LegalInfo }) {
  return (
    <>
      <h1 className="text-3xl font-black">Privacy Policy</h1>
      <p className="muted">Version {l.privacyVersion}. This policy explains how {who(l)} handles personal data in {l.appName}. We are the "controller" of account data. For business data inside a shop, the shop owner decides what is recorded.</p>
      <p className="mt-4 rounded-2xl bg-emerald-50 p-4 font-semibold text-emerald-950 dark:bg-emerald-950/40 dark:text-emerald-100">
        In short: we collect only what we need to run the app. We never sell or share your data for advertising. We use no tracking or advertising cookies. You can download or delete your data yourself at any time.
      </p>

      <H>What we collect</H>
      <ul>
        <li><b>Account:</b> your name, email address and profile picture from Google Sign-In; your birth month and year (only to apply age rules); your country; when you accepted our Terms and Privacy Policy.</li>
        <li><b>Shop and team:</b> the shops you belong to, your role, invitations you send or receive (including the invitee's email address), and a log of important team actions (for example role changes), kept for security.</li>
        <li><b>Business content you enter:</b> cards, photos, purchases, sales (which may include buyer usernames you type in), expenses, shows, follower counts and settings.</li>
        <li><b>Shop pages:</b> what a shop chooses to publish on its public page, and daily totals of page visits and link taps. We don't record who visited (no visitor profiles, no tracking cookies on shop pages). To thank shops for bringing in new shops, we keep a one-way coded fingerprint of the new owner's email address and which shop page they came from (legitimate interests).</li>
        <li><b>Technical data:</b> a sign-in cookie, and standard server logs (such as IP address, browser and time of request) used for security and troubleshooting.</li>
      </ul>
      <p>We do not ask for or want sensitive data (such as health, religion or government ID numbers). Please don't enter it.</p>

      <H>Why we use it (legal bases under GDPR)</H>
      <ul>
        <li><b>To provide the service you asked for</b>: your account, shops, teams and features (contract, Art. 6(1)(b)).</li>
        <li><b>To keep the service secure</b>, prevent abuse and fix problems (legitimate interests, Art. 6(1)(f)).</li>
        <li><b>To apply age rules and record consents</b>, including a parent's or guardian's confirmation for teens (legal obligation and legitimate interests; Art. 8 for children's consent).</li>
        <li><b>Optional AI recognition</b>: card photos are sent to an AI company only when someone in your shop uses "Identify with AI" or "Scan cards" (contract, at your request).</li>
        <li><b>AI credits</b>: we keep a record of each shop's credit balance, purchases and use, and who asked for a credit pack, to bill correctly (contract and legal obligation). Payment records are kept even if the shop is deleted. To give free welcome credits only once per person, we keep a one-way coded fingerprint of your email address (not the address itself), even after you delete your account (legitimate interests: preventing abuse).</li>
      </ul>

      <H>Who we share it with</H>
      <p>We share personal data only with service providers that help us run {l.appName}, under contracts that require them to protect it, or when required by law:</p>
      <ul>
        <li><b>Microsoft Azure</b>: hosting and storage, located in {l.hostingRegion}.</li>
        <li><b>Google</b>: sign-in (Google receives the sign-in request; we receive your basic profile).</li>
        <li><b>Anthropic</b>: AI card recognition with shop credits, only for photos you choose to scan. Anthropic does not use API data to train its models by default.</li>
        <li><b>Your own AI company (if you connect one)</b>: when you connect your own AI account, its key is stored encrypted only in your browser on that device. We never receive it. Photos you scan go straight from your device to that company, and we only receive the card details it reads back. That company's own privacy policy applies.</li>
        <li><b>TCGdex</b>: card look-ups. Only card names and numbers are sent, never your personal data.</li>
        <li><b>Firecrawl</b>: the deal finder. Only the card's name and number, or a public listing link, are sent, never your personal data.</li>
      </ul>
      <p>Members of a shop can see that shop's data and the names and emails of its team members. We do <b>not sell</b> personal information and do <b>not share</b> it for cross-context behavioural advertising.</p>

      <H>International transfers</H>
      <p>Your data is stored in {l.hostingRegion}. If you are in the EU, EEA, UK or Switzerland, transfers to the US rely on the EU-US Data Privacy Framework (and its UK and Swiss extensions) where our providers are certified, and/or the European Commission's Standard Contractual Clauses.</p>

      <H>How long we keep it</H>
      <ul>
        <li>Account data: until you delete your account.</li>
        <li>Shop data: until the shop owner deletes the data or the shop, or deletes their account.</li>
        <li>Backups: automatic backups are overwritten within 14 days, so deleted data disappears from backups within about two weeks.</li>
        <li>Security logs: up to 12 months. When you delete your account, your name and email are removed from the team log.</li>
      </ul>

      <H>Your rights</H>
      <p><b>Everyone:</b> you can see, correct, download and delete your data. Use <b>Account → Download my data</b> and <b>Account → Delete my account</b>; shop owners can download all shop data from Settings.</p>
      <p><b>EU/EEA/UK (GDPR):</b> you have the right to access, rectification, erasure, restriction, data portability and objection, and to withdraw consent at any time. You may also complain to your local data protection authority.</p>
      <p><b>US states (for example California, Colorado, Connecticut, Virginia and others):</b> you have the right to know, access, correct and delete your personal information, and to opt out of its sale or sharing. We do not sell or share it, so there is nothing to opt out of, and we honour Global Privacy Control signals. We will not discriminate against you for using your rights. You may use an authorised agent.</p>
      <p>To make any other request, {contact(l)}. We will answer within one month (GDPR) or 45 days (US state laws), and may need to verify your identity.</p>

      <H>Children</H>
      <p>{l.appName} is not for children under 13, and we do not knowingly collect their personal data. If you believe a child under 13 has used {l.appName}, contact us and we will delete their data. Teens aged 13–17 can only use the app as part of a shop whose adult owner has confirmed being their parent or legal guardian. A parent or guardian can review, change or delete their teen's data, or stop their access, at any time by removing them from the shop or contacting us.</p>

      <H>Security</H>
      <p>We use HTTPS encryption, signed http-only cookies, separate storage for each shop, role-based permissions, rate limiting and daily backups. No system is perfectly secure; if we learn of a breach that affects you, we will notify you and the authorities as the law requires.</p>

      <H>Cookies</H>
      <p>We use only strictly necessary cookies (see the Cookie Notice). No analytics, advertising or tracking cookies.</p>

      <H>Changes</H>
      <p>If we make material changes, we will ask you to review the new version in the app.</p>
    </>
  );
}

export function Disclaimer({ l }: { l: LegalInfo }) {
  return (
    <>
      <h1 className="text-3xl font-black">Disclaimer</h1>
      <ul className="mt-4">
        <li><b>Not affiliated.</b> {l.appName} is an independent tool. It is not affiliated with, endorsed by or sponsored by Nintendo, The Pokémon Company, Creatures Inc., GAME FREAK inc., Whatnot, eBay, TCGplayer, Cardmarket, PriceCharting, TCGdex, Google or Anthropic. Pokémon and all related names are trademarks of their respective owners and are used only to identify cards.</li>
        <li><b>Estimates, not guarantees.</b> Market prices, fees, profit, break-even prices, deal ratings and AI card identification are estimates that may be wrong or out of date. Check them before acting.</li>
        <li><b>No professional advice.</b> Nothing here is financial, investment, tax, accounting or legal advice. Card values go up and down; you could lose money.</li>
        <li><b>Your responsibility.</b> You decide what to buy, sell and charge, and you are responsible for following marketplace rules (including age limits), consumer laws and tax rules where you live.</li>
        <li><b>Card images</b> come from TCGdex and remain the property of their respective rights holders.</li>
      </ul>
      <p>See the Terms of Service for the full limitation of liability.</p>
    </>
  );
}

export function Cookies({ l }: { l: LegalInfo }) {
  return (
    <>
      <h1 className="text-3xl font-black">Cookie Notice</h1>
      <p className="mt-4">{l.appName} uses only these strictly necessary cookies. They are required for the site to work, so no consent banner is needed under EU and UK rules. We use no analytics, advertising or tracking cookies.</p>
      <table className="mt-4 w-full text-left text-sm">
        <thead><tr className="border-b border-slate-200 dark:border-slate-700"><th className="py-2">Cookie</th><th>Purpose</th><th>Lasts</th></tr></thead>
        <tbody>
          <tr className="border-b border-slate-100 dark:border-slate-800"><td className="py-2 font-mono">cbm_session</td><td>Keeps you signed in (signed, http-only)</td><td>30 days</td></tr>
          <tr className="border-b border-slate-100 dark:border-slate-800"><td className="py-2 font-mono">cbm_shop</td><td>Remembers which shop you're working in</td><td>Up to 13 months</td></tr>
        </tbody>
      </table>
      <p className="mt-4">When you click "Continue with Google", Google may set its own cookies under Google's privacy policy. The app also keeps small preferences in your browser's local storage (for example, the last shop you used); they never leave your device.</p>
    </>
  );
}

const DOCS: Record<string, { title: string; C: (p: { l: LegalInfo }) => ReactElement }> = {
  terms: { title: 'Terms of Service', C: Terms },
  privacy: { title: 'Privacy Policy', C: Privacy },
  disclaimer: { title: 'Disclaimer', C: Disclaimer },
  cookies: { title: 'Cookie Notice', C: Cookies },
};

export function LegalFooter({ className = '' }: { className?: string }) {
  return (
    <nav aria-label="Legal" className={`flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs font-semibold ${className}`}>
      <Link className="hover:underline" to="/terms">Terms</Link>
      <Link className="hover:underline" to="/privacy">Privacy</Link>
      <Link className="hover:underline" to="/disclaimer">Disclaimer</Link>
      <Link className="hover:underline" to="/cookies">Cookies</Link>
      {SUPPORT_URL && <a className="hover:underline" href={SUPPORT_URL} target="_blank" rel="noopener noreferrer">♥ Support us on Patreon</a>}
    </nav>
  );
}

export default function LegalPage({ l, doc }: { l: LegalInfo; doc: string }) {
  const d = DOCS[doc] ?? DOCS.terms;
  return (
    <div className="min-h-dvh bg-white px-4 py-6 dark:bg-slate-950">
      <article className="legal mx-auto max-w-3xl">
        <Link to="/" className="btn-ghost -ml-3 mb-4 h-10 px-3 text-sm"><ArrowLeft className="h-4 w-4" /> Back</Link>
        <d.C l={l} />
        <hr className="my-8 border-slate-200 dark:border-slate-800" />
        <LegalFooter className="muted" />
      </article>
    </div>
  );
}
