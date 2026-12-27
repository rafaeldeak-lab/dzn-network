# Survivor cards

Open [Survivor cards](/player/compare) from Player Hub, the Vault or a published player profile. Pick a public handle or paste a DZN player link. A signed-in player sees their own saved card first. [Public card links](/survivor-cards) open outside the signed-in Player Hub so guests can compare two published profiles. The first card's chosen tracker is featured when both players have that score. The selector and stat rows change the round without changing anyone's saved settings.

## Design research

The table describes the official mechanics in the linked releases. Older operations and patch notes are historical examples. Event schedules, prices and drop rates vary and are outside the comparison.

| System | How it works in the reference | Decision for DZN |
| --- | --- | --- |
| [CS:GO Arms Deal](https://www.counter-strike.net/armsdeal/faq.php) | Themed weapon collections, case finishes and item-specific kill counters give a cosmetic an identity. | Put a real tracker beside the survivor. Keep kills at player level because DZN cannot prove a cosmetic was equipped in DayZ. |
| [CS:GO Operation Riptide](https://www.counter-strike.net/operationriptide) | Weekly mission cards offered choices. Stars could buy rewards including agents, cases, patches and stickers. Mission progress upgraded the operation coin. | Use an earned milestone for Aurora and let players choose the look independently. Keep the tracker separate from checkout. |
| [CS2 finish design](https://www.counter-strike.net/workshop/workshopstyleguide) and [Armory](https://store.steampowered.com/sale/armory) | Pattern variation, contrast and colour affect how rare finishes look. Armory passes progress with XP. The update added charms and previewing accessories on owned items. | Show live previews of the equipped model, with contrasting frames, particles and a foil light pass. Keep gear inspectable and recognisable at small sizes. |
| [CS2 trade ups](https://help.steampowered.com/en/faqs/view/0151-608B-BCAA-D7D5) and [Premier seasons](https://www.counter-strike.net/newsentry/511855214544814488?l=english) | Trade ups exchange eligible inventory for a new item. Weekly care packages and season medals serve different purposes. | Keep DZN item ownership intact. No trading, item destruction or competitive medal from a purchase. |
| [Apex customisation](https://help.ea.com/en/articles/apex-legends/how-to-customize-legends-and-weapons/) and [Shockwave trackers](https://www.ea.com/games/apex-legends/apex-legends/news/shockwave-patch-notes) | Legend skins, banners, emotes and finishers cover different display contexts. Tracker art and the tracked number can be selected independently. | Select the finish and featured stat separately. The outfit follows My survivor. Focus changes animate the number and illuminate the leading card. |
| [Apex packs and currency](https://help.ea.com/en/articles/apex-legends/crafting-and-currency/) | Three-item packs can include cosmetics or crafting currency. Duplicate handling uses crafting metals. Some packs support character and weapon wishlists. | Keep DZN's existing no-repeat draws and owned-only inventory. Keep paid drops out of card scores. No new currency or weighted odds. |
| [Apex progression](https://help.ea.com/en/articles/apex-legends/battle-pass/) and [weapon mastery](https://help.ea.com/en/articles/apex-legends/guns-and-weapons/) | Daily and weekly challenges advance a seasonal track. Weapon progression has its own XP and trials. | Distinguish Games XP from DayZ performance and collection breadth. Display an attainable next goal without a second XP balance. |
| [Apex Prestige](https://www.ea.com/games/apex-legends/apex-legends/faq) and [Ranked](https://help.ea.com/en/articles/apex-legends/ranked/) | Prestige challenges unlock selectable cosmetic stages. Sustained results across splits can upgrade the season badge to an animated version. | Give players an earned animated finish at 12 distinct active free unlocks. Previous finishes stay selectable. Existing Games Hub insignia and levels retain their own thresholds. |

## Data and consent

- DayZ kills, K/D and best distance use DZN's trusted public-server aggregate. A hidden or missing score cannot lose. K/D requires at least one death. Longest kill requires a measured kill. Compare displayed precision so equal labels tie.
- Games XP sums the same available reward ledgers as Games Hub, even during arcade maintenance. Missing XP data stays unavailable. This feature cannot grant XP or start games.
- Earned items count distinct active daily and login cosmetics. Legendary+ is the subset marked legendary or mythic. Only the owner sees the combined collection total. Reversing an item removes its contribution and suppresses Aurora below the unlock threshold.
- The Vault stores the finish, preferred tracker and optional sharing choice in the existing versioned showcase. Saving the card also saves current showcase changes. Publication requires an enabled profile and published showcase. Games XP and earned totals additionally require an explicit card opt-in and the profile XP preference. Existing showcases default to hidden totals. Gameplay follows its own profile preference.
- Shared links contain public handles and a tracker only. Public reads omit session credentials. A link rechecks what is public when opened. The owner may see more than a visitor. No match history, wagers, leaderboards or rewards are created by comparisons.

## Checks

Run the existing Vault UI, Vault security, Vault cabinets, player profile privacy and public player viewer suites. Check the editor, guest, private and two-public-card flows on narrow phones and desktop. Test the tracker selector, ties, a hidden profile, gear inspection, disabled progress sharing and an unpublished showcase.
