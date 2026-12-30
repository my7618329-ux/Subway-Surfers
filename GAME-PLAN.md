# Neon Metro Runner — Poora Idea, Script aur Plan

## 1. Game ka Idea
Neon Metro Runner ek original 3D endless-runner browser game hai. Player **Chhotu Veer** hai — ek chhota, taqatwar, khush-mizaaj desi kid hero (teal kurta-style top, maroon bottom, laal headband, side tuft) — jo neon metro city ki 3 railway tracks par daudta hai aur ek police officer uske peeche pada hai.

**Copyright note:** Chhota Bheem ka naam, chehra aur costume copyrighted hain, isliye game mein woh istemal nahi kiya gaya hai. Chhotu Veer bilkul original character hai, taaki copyright claim na aaye aur Poki approval safe rahe. Officer bhi generic original hai, koi asli insignia/logo nahi hai. Use trains, barriers, signs aur cones se bachna hai, coins aur power-ups collect karne hain, missions poore karne hain, aur har district ka distance goal poora karke aage badhna hai. Jaise-jaise distance badhta hai, speed aur difficulty badhti jaati hai.

Ye game endless-runner genre se inspired hai, lekin iska naam, character, city design, music aur saare assets original hain. Kisi doosre game ke characters, logos, maps, sounds ya assets copy nahi kiye gaye hain, taaki copyright problem na aaye aur Poki approval ke chances behtar rahein.

## 2. Story / Script
- Game shuru hone par Chhotu Veer aur police officer track par khade hote hain, camera ki taraf dekhte hue. Veer uchhal-kood kar haath hila raha hota hai, officer pair thapthapa kar use ghoor raha hota hai. Screen par bada **TAP TO PLAY** chamakta hai.
- Player tap karta hai to Veer turant mud kar bhaagna shuru kar deta hai (koi countdown nahi), officer peeche-peeche daudta hai aur kuch seconds mein peeche chhoot jata hai.
- Subah ka time hai. Veer metro depot se apni daud shuru karta hai.
- Pehle district Dawn Depot mein halki subah ki roshni hai.
- Phir Midday Market mein tez din, bheed-bhaad wala sheher.
- Rainy Rush mein baarish, geeli sadak aur reflections.
- Dusk District mein shaam ka orange-purple aasmaan.
- Neon Night mein andhera, neon lights, train ki headlights aur volumetric beams sabse zyada chamakte hain.
- Har district clear karne par reward milta hai aur agla district shuru hota hai. 5 districts ke baad cycle phir chalta hai, lekin speed aur mushkil badhti rehti hai.
- Crash hone par officer fataak se daud kar aata hai aur Veer ko kandhe se pakad leta hai — screen par **"Pakda Gaya!"** aata hai, phir game-over panel khulta hai. Player 50 coins dekar ya rewarded ad dekh kar revive ho sakta hai, tab Veer officer se chhoot kar phir bhaagta hai.

## 3. Gameplay Loop
1. Loading screen ke baad tap-to-play scene aata hai: Veer aur officer track par khade, TAP TO PLAY chamakta hai. Missions/Shop/Settings/Daily ke chhote buttons bhi wahin hain.
2. Player kahin bhi tap karta hai, Veer turant bhaagna shuru kar deta hai, officer peeche chase karta hai aur phir peeche chhoot jata hai.
3. Runner apne aap aage daudta hai. Player lane badalta hai, jump karta hai aur slide karta hai.
4. Coins, power-ups aur near-miss se score badhta hai.
5. District ka distance goal poora hone par victory/district-clear screen aur coin reward milta hai.
6. Crash par game over, phir revive, restart ya menu ka option milta hai.
7. Coins se outfits khareede ja sakte hain. Missions aur achievements se extra coins milte hain. Roz daily reward +100 coins milta hai.

## 4. Controls
- **Mobile par sirf screen touch/swipe — koi left/right/jump/slide button nahi hai.**
- Tap anywhere: game shuru (Tap to Play)
- Swipe left/right: lane change (turant trigger hota hai, ek drag mein kai moves chain ho sakte hain)
- Swipe up: jump (buffered — thoda pehle swipe karne par landing par jump ho jata hai)
- Swipe down: slide/roll
- Desktop par mouse drag, arrow keys/WASD/Space bhi chalte hain. P ya Esc: pause
- Mobile, tablet aur desktop teeno supported hain. Portrait aur landscape dono chalte hain.

## 5. Districts / Levels
1. Dawn Depot — goal 500m, subah ki roshni
2. Midday Market — goal 650m, tez din
3. Rainy Rush — goal 750m, baarish aur geeli sadak
4. Dusk District — goal 850m, shaam
5. Neon Night — goal 1000m, neon raat aur halki baarish

District clear reward: 40 coins se shuru, har agle district par +20 coins zyada.

## 6. Obstacles aur Interactive Objects
- Khadi trains, jinki chhat par ramp se chadh kar dauda ja sakta hai
- Saamne se aati trains, horn aur warning banner ke saath
- Barriers jinpar jump karna hai
- Upar wale signs jin ke neeche slide karna hai
- Cones aur todne wale crates, jo takrane par bikhar jaate hain
- Blink karte railway signals
- Spawn pattern hamesha aisa rakha gaya hai ki teeno lanes ek saath band na hon, taaki player ke paas bachne ka raasta hamesha rahe

## 7. Power-ups
- Coin Magnet: aas-paas ke coins khinch leta hai
- Shield: ek crash se bachata hai
- 2x Score: kuch der ke liye double score
- Super Sneakers: zyada unchi jump
- Near-miss bonus: obstacle ke bilkul paas se nikalne par extra score aur slow-motion flash

## 8. Missions / Tasks
- Coin Collector: kul 250 coins — reward 60
- City Sprinter: kul 2,000m daudo — reward 80
- High Flyer: 60 baar jump — reward 50
- Low Rider: 40 baar slide — reward 50
- Daredevil: 25 near misses — reward 120
- Power Hungry: 15 power-ups — reward 100
- Coin Tycoon: kul 1,500 coins — reward 250
- Marathon Runner: kul 10,000m daudo — reward 300

## 9. Achievements
- First Run
- Score 10,000
- 500 Coin Bank
- District Cleared
- 10 Near Misses

## 10. Shop / Outfits
- Veer Teal — free
- Cricket Blue — 150 coins
- Violet Volt — 300 coins
- Mint Fresh — 450 coins
- Festival Green — 600 coins

## 11. Graphics Plan
- Detailed 3D models: runner ke haath-pair, kohni-ghutne, cap, backpack aur shoes alag-alag bane hain, run/jump/slide/lean animation ke saath
- Trains par asli jaisi texture mapping: windows, doors, stripe, grime, roof AC units, pantograph, bogies aur wheels
- Train ki headlights: chamakti lights, volumetric beam cones, glow aur asli spotlights
- Track: rails, sleepers, ballast (patthar), platform, deewarein, tiles, posters, pillars, overhead wires, signals, buildings ki jalti khidkiyaan, street lamps
- Lighting: shadows, fog, reflections, puddles, tone mapping, day-night cycle, baarish ke particles
- Camera: menu orbit, countdown cinematic sweep, speed par FOV effect, crash/landing shake
- Quality settings: Auto/Low/Medium/High. **Auto** medium se shuru hota hai aur FPS girne par resolution/shadows khud kam karke game smooth rakhta hai, FPS sudharne par wapas badha deta hai
- Smoothness pass: geometry/material cache reuse, kam shadow casters, ek hi headlight spotlight, chhoti textures, kam particles, HUD updates throttle, lane switch ~0.14 second mein snappy

Note: Ye browser ke hisaab se high-quality stylized-realistic 3D hai. PC/console jaisi photo-real graphics browser mein daalne se mobile par lag aur Poki par slow loading ki problem aayegi, isliye quality aur performance ka balance rakha gaya hai.

## 12. Sound Plan
- Background music aur saare sound effects code se bane hain, koi audio file nahi hai
- Coin, jump, slide, crash, power-up, button click, train horn aur jeet ki awaazein
- Settings mein music aur SFX volume alag-alag control hota hai

## 13. Screens / UI Flow
Loading screen → Tap-to-Play scene (Veer + officer khade, Missions, Shop, Settings, How to Play, Daily Reward buttons) → Tap → chase intro → Game HUD (score, coins, distance, district progress, power-up timers, pause) → Pause menu → District-clear screen → Crash par officer pakadta hai ("Pakda Gaya!") → Game over screen (revive, restart, menu)

## 14. Save System
Best score, coin bank, outfits, missions, achievements, daily reward aur settings browser mein save hote hain. Page reload karne par progress bana rehta hai.

## 15. Ads aur Poki Plan
- Ads sirf Poki ke system se aayenge, koi doosra ad network nahi hai
- Crash ke baad rewarded ad dekh kar revive, aur restart par commercial break — dono Poki SDK ke liye ready hain
- GitHub version mein SDK na hone par simulated countdown dikhta hai
- Poki submission se pehle: Three.js ko build ke andar bundle karna hoga (Poki external requests block karta hai), official Poki SDK lagana hoga, thumbnail aur 3 screenshots banane honge, phir Poki playtesting, player-fit test aur web-fit test hoga. Approval Poki ke review par hai, guarantee nahi di ja sakti

## 16. Technical Plan
- Files: index.html (screens), style.css (UI design), game.js (poora game engine)
- Technology: HTML, CSS, JavaScript aur Three.js 3D engine
- Game Mohit ke GitHub repository my7618329-ux/Subway-Surfers mein rakha hai
- GitHub Pages on karne se game ka seedha playable link ban jayega
- Performance ke liye environment recycle hota hai, pixel ratio cap hai, tab hide hone par game pause ho jata hai

## 17. Aage ka Plan
1. GitHub Pages on karke playable link banana
2. Mohit ka playtest: graphics, controls, speed aur sound par feedback
3. Feedback ke hisaab se polish aur bug fix
4. Poki-ready build: Three.js bundle, Poki SDK, thumbnail, screenshots
5. Poki par submit karke playtesting shuru karna
6. Isi quality par baaki 9 games ek-ek karke banana
