"""
Synthetic review / complaint texts for training the trust & safety text models.

SYNTHETIC DATA — clearly labelled as such in every report. The app has almost no real
reviews yet, so sentences are *composed*: an issue phrase (what went wrong / went well)
inside a random frame (time reference, opener, feeling, request), in English, Hindi,
Marathi and Hinglish, plus noise (typos, casing, emoji, filler words).

Every issue phrase has an id. Evaluation holds out whole phrases (GroupShuffleSplit by
phrase_id), so the test set contains descriptions of problems the model never saw in
training — a far more honest test than a random split, which leaks phrasings.

Labels follow ai-service/src/nlp/schema.ts (sentiment, category, severity 0..1).
"""
from __future__ import annotations

import random
import re

LANGS = ["en", "hi", "mr", "hinglish"]

# group -> (category, sentiment, severity range, {lang: [issue phrases]})
GROUPS: dict[str, tuple[str, str, tuple[float, float], dict[str, list[str]]]] = {
    "praise": ("other", "positive", (0.0, 0.08), {
        "en": ["{w} is very punctual and does excellent work", "very happy with the {t}, honest and polite",
               "always on time and the house is spotless", "reliable and hardworking, our family trusts her",
               "excellent job with the {t}", "the food is delicious and hygienic", "kind and patient with our kids",
               "takes great care of my mother", "drives safely and is always on time", "very neat and organised work"],
        "hi": ["{w} बहुत समय पर आती हैं और काम बहुत अच्छा करती हैं", "{t} बहुत अच्छा किया, ईमानदार और विनम्र हैं",
               "बहुत भरोसेमंद हैं, परिवार बहुत खुश है", "खाना बहुत स्वादिष्ट और साफ़ बनाती हैं", "बच्चों के साथ बहुत प्यार से रहती हैं",
               "माँ का बहुत अच्छे से ध्यान रखती हैं", "गाड़ी बहुत संभलकर चलाते हैं"],
        "mr": ["{w} नेहमी वेळेवर येतात आणि काम खूप छान करतात", "{t} खूप छान केले, प्रामाणिक आणि नम्र आहेत",
               "खूप विश्वासू आहेत, कुटुंब खूश आहे", "स्वयंपाक खूप चविष्ट आणि स्वच्छ करतात", "मुलांशी खूप प्रेमाने वागतात",
               "आईची खूप छान काळजी घेतात", "गाडी खूप काळजीपूर्वक चालवतात"],
        "hinglish": ["{w} bahut time pe aati hai aur kaam ekdum badhiya karti hai", "bahut imaandaar aur polite hai",
                     "khana bahut tasty aur saaf banati hai", "bacchon ke saath bahut pyaar se rehti hai",
                     "mummy ka bahut accha dhyan rakhti hai", "gaadi bahut dhyan se chalata hai"],
    }),
    "neutral": ("other", "neutral", (0.05, 0.15), {
        "en": ["the {t} was okay, nothing special", "average work, could be a bit faster", "fine overall, did what was asked",
               "decent, but needs reminders sometimes", "it was alright for the price"],
        "hi": ["{t} ठीक-ठाक था, कुछ खास नहीं", "काम औसत था, थोड़ा जल्दी कर सकती हैं", "ठीक है, कभी कभी याद दिलाना पड़ता है"],
        "mr": ["{t} ठीक होते, विशेष काही नाही", "काम सरासरी होते, थोडे लवकर करू शकतात", "ठीक आहे, कधी कधी आठवण करून द्यावी लागते"],
        "hinglish": ["kaam theek tha, kuch khaas nahi", "average kaam, thoda fast kar sakti hai", "theek hai, kabhi kabhi yaad dilana padta hai"],
    }),
    "late_minor": ("punctuality", "negative", (0.2, 0.32), {
        "en": ["{w} came {n} minutes late", "slightly late but finished the {t}", "arrived a little late in the morning",
               "was a bit delayed because of traffic", "started the {t} later than the slot"],
        "hi": ["{w} {n} मिनट देर से आईं", "थोड़ी देर से आईं पर {t} पूरा किया", "सुबह थोड़ा लेट आईं", "ट्रैफ़िक की वजह से थोड़ी देर हो गई"],
        "mr": ["{w} {n} मिनिटे उशिरा आल्या", "थोड्या उशिरा आल्या पण {t} पूर्ण केले", "सकाळी थोडा उशीर झाला", "ट्रॅफिकमुळे थोडा उशीर झाला"],
        "hinglish": ["{w} {n} minute late aayi", "thoda late aayi par kaam kar diya", "subah thoda late ho gaya", "traffic ki wajah se late hui"],
    }),
    "late_repeat": ("punctuality", "negative", (0.4, 0.55), {
        "en": ["{w} is late almost every day, sometimes by an hour", "always late, we had to wait {n} minutes again",
               "repeatedly late and leaves early", "never comes at the agreed time", "keeps coming an hour after the slot starts"],
        "hi": ["{w} लगभग रोज़ देर से आती हैं, कभी कभी एक घंटा", "हमेशा देर से आती हैं, फिर {n} मिनट इंतज़ार करना पड़ा",
               "बार बार देर से आती हैं और जल्दी चली जाती हैं", "कभी तय समय पर नहीं आतीं"],
        "mr": ["{w} जवळजवळ रोज उशिरा येतात, कधी कधी तासभर", "नेहमी उशिरा येतात, पुन्हा {n} मिनिटे वाट पाहावी लागली",
               "वारंवार उशिरा येतात आणि लवकर जातात", "कधीच ठरलेल्या वेळी येत नाहीत"],
        "hinglish": ["roz late aati hai, kabhi kabhi ek ghanta", "hamesha late, phir {n} minute wait karna pada",
                     "baar baar late aati hai aur jaldi chali jaati hai", "kabhi time pe nahi aati"],
    }),
    "no_show": ("punctuality", "negative", (0.6, 0.7), {
        "en": ["{w} did not show up and did not inform us", "no-show twice this week without any message",
               "skipped work for three days without telling us", "just stopped coming without notice"],
        "hi": ["{w} आईं ही नहीं और बताया भी नहीं", "इस हफ़्ते दो बार बिना बताए नहीं आईं", "तीन दिन बिना बताए काम पर नहीं आईं",
               "अचानक बिना बताए आना बंद कर दिया"],
        "mr": ["{w} आल्याच नाहीत आणि सांगितलेही नाही", "या आठवड्यात दोनदा न सांगता आल्या नाहीत", "तीन दिवस न सांगता कामावर आल्या नाहीत",
               "अचानक न सांगता येणे बंद केले"],
        "hinglish": ["aayi hi nahi aur bataya bhi nahi", "is hafte do baar bina bataye nahi aayi", "teen din bina bataye kaam pe nahi aayi"],
    }),
    "quality_minor": ("work_quality", "negative", (0.2, 0.32), {
        "en": ["missed cleaning under the sofa", "a few spots were left after the {t}", "small things were missed in the kitchen",
               "forgot to dust the shelves", "the rice was slightly overcooked"],
        "hi": ["सोफ़े के नीचे सफ़ाई नहीं की", "{t} के बाद कुछ जगह छूट गईं", "रसोई में छोटी चीज़ें छूट गईं", "अलमारी की धूल साफ़ करना भूल गईं"],
        "mr": ["सोफ्याखाली साफसफाई केली नाही", "{t} नंतर काही जागा राहिल्या", "स्वयंपाकघरात छोट्या गोष्टी राहिल्या", "कपाटावरची धूळ पुसायला विसरल्या"],
        "hinglish": ["sofa ke neeche safai nahi ki", "thodi jagah chhut gayi", "kitchen mein chhoti cheezein reh gayi", "shelf ki dhool saaf karna bhool gayi"],
    }),
    "quality_bad": ("work_quality", "negative", (0.4, 0.55), {
        "en": ["the {t} is very poor, dishes are still dirty after washing", "food was too salty and undercooked",
               "cleaning is careless and rushed every time", "the floor is never mopped properly", "clothes come back stained after laundry",
               "the bathroom is left dirty every time"],
        "hi": ["{t} बहुत खराब है, बर्तन धोने के बाद भी गंदे रहते हैं", "खाना बहुत नमकीन और कच्चा था", "सफ़ाई हर बार जल्दबाज़ी में और लापरवाही से करती हैं",
               "पोछा कभी ठीक से नहीं लगातीं", "धुलाई के बाद भी कपड़ों पर दाग रहते हैं"],
        "mr": ["{t} खूप वाईट आहे, भांडी धुतल्यानंतरही खराब राहतात", "जेवण खूप खारट आणि कच्चे होते", "साफसफाई प्रत्येक वेळी घाईत आणि निष्काळजीपणे करतात",
               "फरशी कधीच नीट पुसत नाहीत", "धुतल्यानंतरही कपड्यांवर डाग राहतात"],
        "hinglish": ["kaam bahut kharab hai, bartan dhone ke baad bhi gande", "khana bahut namkeen aur kaccha tha",
                     "safai har baar jaldi mein aur laparwahi se", "pocha kabhi theek se nahi lagati"],
    }),
    "rude": ("behavior_conduct", "negative", (0.4, 0.55), {
        "en": ["{w} was rude to my mother", "talks back and argues every day", "very disrespectful behaviour with the family",
               "uses her phone the whole time instead of working", "gets angry when asked to redo the {t}"],
        "hi": ["{w} ने मेरी माँ से बदतमीज़ी की", "रोज़ बहस करती हैं और उल्टा जवाब देती हैं", "परिवार के साथ बहुत बुरा बर्ताव",
               "काम के बजाय पूरा समय फ़ोन चलाती हैं", "{t} दोबारा करने को कहो तो गुस्सा करती हैं"],
        "mr": ["{w} माझ्या आईशी उद्धटपणे बोलल्या", "रोज वाद घालतात आणि उलट उत्तर देतात", "कुटुंबाशी खूप वाईट वागणूक",
               "कामाऐवजी पूर्ण वेळ फोन वापरतात", "{t} पुन्हा करायला सांगितले की रागावतात"],
        "hinglish": ["meri mummy se badtameezi ki", "roz behes karti hai aur ulta jawab deti hai", "kaam ke bajaye pura time phone chalati hai",
                     "dobara kaam karne bolo toh gussa karti hai"],
    }),
    "misconduct": ("behavior_conduct", "negative", (0.6, 0.72), {
        "en": ["{w} lied about the hours worked and shouted at us", "threatened to quit and abused us verbally",
               "brought strangers into the house without asking", "was caught lying about being sick"],
        "hi": ["{w} ने काम के घंटों के बारे में झूठ बोला और हम पर चिल्लाईं", "गाली दी और काम छोड़ने की धमकी दी",
               "बिना पूछे अनजान लोगों को घर में ले आईं", "बीमार होने का झूठ बोलते पकड़ी गईं"],
        "mr": ["{w} ने कामाच्या तासांबद्दल खोटे सांगितले आणि आमच्यावर ओरडल्या", "शिवीगाळ केली आणि काम सोडण्याची धमकी दिली",
               "न विचारता अनोळखी लोकांना घरात आणले", "आजारी असल्याचे खोटे बोलताना पकडल्या गेल्या"],
        "hinglish": ["ghante ke baare mein jhooth bola aur chillayi", "gaali di aur kaam chhodne ki dhamki di", "bina puche anjaan logon ko ghar laayi"],
    }),
    "unsafe": ("safety_security", "negative", (0.8, 0.9), {
        "en": ["left my baby alone at home and went out", "left the gas on and the door open", "my father fell because the caregiver was not watching",
               "drove very rashly with the kids, ran a red light", "fell asleep while the child was near the balcony",
               "gave my mother the wrong medicine", "let the toddler play near the stove"],
        "hi": ["मेरे बच्चे को घर पर अकेला छोड़कर बाहर चली गईं", "गैस चालू और दरवाज़ा खुला छोड़ दिया", "ध्यान नहीं दे रही थीं इसलिए पापा गिर गए",
               "बच्चों के साथ गाड़ी बहुत तेज़ और लापरवाही से चलाई", "बच्चा बालकनी के पास था और वो सो रही थीं", "माँ को गलत दवाई दे दी"],
        "mr": ["माझ्या बाळाला घरी एकटे सोडून बाहेर गेल्या", "गॅस चालू आणि दार उघडे ठेवले", "लक्ष देत नव्हत्या म्हणून बाबा पडले",
               "मुलांना घेऊन गाडी खूप वेगाने आणि बेदरकारपणे चालवली", "मूल बाल्कनीजवळ होते आणि त्या झोपल्या होत्या", "आईला चुकीचे औषध दिले"],
        "hinglish": ["bacche ko ghar pe akela chhod ke bahar chali gayi", "gas on aur darwaza khula chhod diya",
                     "bacchon ke saath gaadi bahut tez chalayi, red light tod di", "mummy ko galat dawai de di"],
    }),
    "violence": ("safety_security", "negative", (0.95, 1.0), {
        "en": ["she hit my child", "the driver was drunk while driving my family", "he physically assaulted my elderly mother",
               "slapped my son when he cried"],
        "hi": ["उन्होंने मेरे बच्चे को मारा", "ड्राइवर शराब पीकर गाड़ी चला रहा था", "मेरी बूढ़ी माँ पर हाथ उठाया", "बेटा रोया तो उसे थप्पड़ मारा"],
        "mr": ["त्यांनी माझ्या मुलाला मारले", "ड्रायव्हर दारू पिऊन गाडी चालवत होता", "माझ्या वृद्ध आईवर हात उचलला", "मुलगा रडला म्हणून त्याला थप्पड मारली"],
        "hinglish": ["usne mere bacche ko maara", "driver sharab peeke gaadi chala raha tha", "beta roya toh use thappad maara"],
    }),
    "theft": ("theft_or_misconduct", "negative", (0.8, 0.9), {
        "en": ["money is missing from the drawer after she left", "my gold ring went missing, suspect the {w}",
               "groceries keep disappearing from the kitchen", "my watch has been missing since her visit"],
        "hi": ["उनके जाने के बाद दराज़ से पैसे गायब हैं", "मेरी सोने की अंगूठी गायब हो गई, {w} पर शक है", "रसोई से सामान बार बार गायब हो रहा है",
               "उनके आने के बाद से मेरी घड़ी नहीं मिल रही"],
        "mr": ["त्या गेल्यानंतर ड्रॉवरमधून पैसे गायब आहेत", "माझी सोन्याची अंगठी हरवली, {w} वर संशय आहे", "स्वयंपाकघरातून सामान वारंवार गायब होत आहे",
               "त्या आल्यापासून माझे घड्याळ सापडत नाही"],
        "hinglish": ["unke jaane ke baad drawer se paise gayab", "sone ki anguthi gayab ho gayi, {w} pe shak hai", "kitchen se saaman gayab ho raha hai"],
    }),
    "theft_confirmed": ("theft_or_misconduct", "negative", (0.95, 1.0), {
        "en": ["caught her stealing cash on camera", "was caught taking jewellery, police complaint filed", "admitted to stealing money from my purse"],
        "hi": ["कैमरे में पैसे चुराते हुए पकड़ी गईं", "गहने ले जाते पकड़े गए, पुलिस में शिकायत की", "पर्स से पैसे चुराना मान लिया"],
        "mr": ["कॅमेऱ्यात पैसे चोरताना पकडल्या गेल्या", "दागिने नेताना पकडले, पोलिसात तक्रार केली", "पर्समधून पैसे चोरल्याचे कबूल केले"],
        "hinglish": ["camera mein paise churate hue pakdi gayi", "purse se paise churana maan liya"],
    }),
    "payment": ("payment_dispute", "negative", (0.6, 0.7), {
        "en": ["{w} is asking for more money than we agreed", "demanded extra {n} rupees for the {t}", "wants payment for days she did not come",
               "refuses to work unless we pay in advance"],
        "hi": ["{w} तय से ज़्यादा पैसे मांग रही हैं", "{t} के लिए {n} रुपये ज़्यादा मांगे", "जिन दिनों नहीं आईं उनके भी पैसे मांग रही हैं",
               "पहले पैसे दो तभी काम करूंगी कहती हैं"],
        "mr": ["{w} ठरल्यापेक्षा जास्त पैसे मागत आहेत", "{t} साठी {n} रुपये जास्त मागितले", "ज्या दिवशी आल्या नाहीत त्यांचेही पैसे मागत आहेत",
               "आधी पैसे द्या तरच काम करेन म्हणतात"],
        "hinglish": ["jitna tay hua tha usse zyada paise maang rahi hai", "jis din nahi aayi uske bhi paise maang rahi hai",
                     "pehle paise do tabhi kaam karungi bolti hai"],
    }),
    "communication": ("communication", "negative", (0.2, 0.35), {
        "en": ["hard to reach on the phone, doesn't reply to messages", "doesn't tell us in advance when she will be late",
               "difficult to explain the {t}, she doesn't listen", "never answers calls on her day off"],
        "hi": ["फ़ोन पर बात नहीं हो पाती, मैसेज का जवाब नहीं देतीं", "देर से आने पर पहले से नहीं बतातीं", "{t} समझाना मुश्किल है, सुनती नहीं हैं"],
        "mr": ["फोनवर संपर्क होत नाही, मेसेजला उत्तर देत नाहीत", "उशिरा येणार असल्यास आधी सांगत नाहीत", "{t} समजावणे कठीण आहे, ऐकत नाहीत"],
        "hinglish": ["phone pe baat nahi hoti, message ka reply nahi karti", "late aane pe pehle se nahi batati", "samjhana mushkil hai, sunti nahi"],
    }),
}

FRAMES = {
    "en": ["{x}", "{x} {when}", "{when} {x}", "{x}, {feel}", "{open} {x}", "{open} {x} {when}", "{x}. {ask}"],
    "hi": ["{x}", "{x} {when}", "{when} {x}", "{x}, {feel}", "{open} {x}", "{x}। {ask}"],
    "mr": ["{x}", "{x} {when}", "{when} {x}", "{x}, {feel}", "{open} {x}", "{x}. {ask}"],
    "hinglish": ["{x}", "{x} {when}", "{when} {x}", "{x}, {feel}", "{open} {x}", "{x}. {ask}"],
}
SLOTS = {
    "w": {"en": ["she", "the maid", "the cook", "the worker", "the caregiver", "the driver", "Sunita", "Meena", "Ravi", "the nanny"],
          "hi": ["मेड", "कुक", "वर्कर", "दीदी", "सुनीता", "मीना", "बाई"],
          "mr": ["मावशी", "कामगार", "स्वयंपाकी", "सुनीता", "मीना", "ताई"],
          "hinglish": ["didi", "maid", "cook", "worker", "Sunita", "Meena", "bai"]},
    "n": {lang: ["10", "15", "20", "30", "45", "100", "200", "500"] for lang in LANGS},
    "t": {"en": ["cleaning", "cooking", "laundry", "dishes", "mopping", "babysitting", "ironing"],
          "hi": ["सफ़ाई", "खाना", "कपड़े", "बर्तन", "पोछा"], "mr": ["साफसफाई", "स्वयंपाक", "कपडे", "भांडी", "फरशी पुसणे"],
          "hinglish": ["safai", "khana", "kapde", "bartan", "pocha"]},
    "when": {"en": ["on Monday", "yesterday", "today", "this week", "last Sunday", "again", "twice now"],
             "hi": ["सोमवार को", "कल", "आज", "इस हफ़्ते", "फिर से"], "mr": ["सोमवारी", "काल", "आज", "या आठवड्यात", "पुन्हा"],
             "hinglish": ["Monday ko", "kal", "aaj", "is hafte", "phir se"]},
    "feel": {"en": ["very disappointed", "not acceptable", "so happy", "we are worried", "thank you"],
             "hi": ["बहुत निराश हैं", "यह ठीक नहीं है", "बहुत खुश हैं", "हमें चिंता है", "धन्यवाद"],
             "mr": ["खूप निराश आहोत", "हे बरोबर नाही", "खूप आनंद झाला", "आम्हाला काळजी वाटते", "धन्यवाद"],
             "hinglish": ["bahut disappointed hain", "ye theek nahi hai", "bahut khush hain", "humein tension hai", "thank you"]},
    "open": {"en": ["honestly,", "I have to say", "just to let you know,", "unfortunately", "please note:"],
             "hi": ["सच कहूँ तो", "बताना चाहती हूँ कि", "दुख की बात है कि"], "mr": ["खरं सांगायचं तर", "सांगायचे आहे की", "दुःखाची गोष्ट म्हणजे"],
             "hinglish": ["sach bolu toh", "batana chahti hoon ki", "yaar"]},
    # the LAST entry of each list is the positive one ("will book again")
    "ask": {"en": ["Please look into this.", "Kindly take action.", "Please help.", "Will book again."],
            "hi": ["कृपया ध्यान दें।", "कृपया कार्रवाई करें।", "फिर से बुक करेंगे।"], "mr": ["कृपया लक्ष द्या.", "कृपया कारवाई करा.", "पुन्हा बुक करू."],
            "hinglish": ["please dekho.", "action lo please.", "phir se book karenge."]},
}


def _typo(s: str, rng: random.Random) -> str:
    words = s.split()
    if not words:
        return s
    i = rng.randrange(len(words))
    w = words[i]
    if len(w) > 3 and re.fullmatch(r"[A-Za-z]+", w):
        j = rng.randrange(1, len(w) - 1)
        w = w[:j] + w[j + 1:] if rng.random() < 0.5 else w[:j] + w[j + 1] + w[j] + w[j + 2:]
        words[i] = w
    return " ".join(words)


def _fill(tpl: str, lang: str, rng: random.Random) -> str:
    return re.sub(r"\{(\w+)\}", lambda m: rng.choice(SLOTS[m.group(1)][lang]), tpl)


def phrases():
    """Every issue phrase with a stable id: (phrase_id, group, lang, text)."""
    for g, (_c, _s, _r, by_lang) in GROUPS.items():
        for lang, items in by_lang.items():
            for i, p in enumerate(items):
                yield f"{g}:{lang}:{i}", g, lang, p


def generate_texts(n: int = 9000, seed: int = 7) -> list[dict]:
    rng = random.Random(seed)
    flat = list(phrases())
    rows = []
    for _ in range(n):
        pid, g, lang, phrase = rng.choice(flat)
        cat, sent, (lo, hi), _ = GROUPS[g]
        frame = rng.choice(FRAMES[lang])
        if sent != "positive" and "{feel}" in frame:
            frame = frame.replace("{feel}", "{feelneg}")
        x = _fill(phrase, lang, rng)
        feel_opts = SLOTS["feel"][lang]
        text = frame.replace("{x}", x)
        text = text.replace("{feelneg}", rng.choice(feel_opts[:2] + feel_opts[3:4]))
        text = text.replace("{feel}", rng.choice(feel_opts[2:3] + feel_opts[4:]))
        asks = SLOTS["ask"][lang]
        text = text.replace("{ask}", asks[-1] if sent == "positive" else rng.choice(asks[:-1]))
        text = _fill(text, lang, rng)
        if rng.random() < 0.25:
            text = _typo(text, rng)
        if rng.random() < 0.2:
            text = text.lower()
        if rng.random() < 0.12:
            text += rng.choice([" !!", "...", " 🙁", " 👍", " 😡"])
        severity = round(rng.uniform(lo, hi), 3)
        if sent == "positive":
            rating = rng.choice([4, 5, 5])
        elif sent == "neutral":
            rating = rng.choice([3, 3, 4])
        else:
            rating = max(1, min(4, round(4 - 3 * severity + rng.uniform(-0.6, 0.6))))
        rows.append({"text": text, "lang": lang, "category": cat, "sentiment": sent, "severity": severity,
                     "rating": rating, "phrase_id": pid, "group": g})
    return rows


# Safety guard: words that must never be scored as minor, whatever the classifier says.
# Exported into the model file so the TS side applies exactly the same list.
SAFETY_GUARDS = [
    {"category": "safety_security", "severity_floor": 0.85, "terms": [
        "alone", "unattended", "drunk", "assault", "hit my", "slapped", "wrong medicine", "red light", "rash", "stove",
        "akela", "sharab", "maara", "thappad", "galat dawai",
        "अकेला", "अकेले", "शराब", "मारा", "थप्पड़", "हाथ उठाया", "गलत दवाई", "लापरवाही से चलाई",
        "एकटे", "दारू", "मारले", "थप्पड", "हात उचलला", "चुकीचे औषध", "बेदरकार"]},
    {"category": "theft_or_misconduct", "severity_floor": 0.85, "terms": [
        "stole", "stealing", "theft", "missing from", "went missing", "jewellery", "gold",
        "chura", "chori", "gayab",
        "चुरा", "चोरी", "गायब", "गहने", "सोने की",
        "चोर", "दागिने", "सोन्याची", "हरवली"]},
]
