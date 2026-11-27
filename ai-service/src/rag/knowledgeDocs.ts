/**
 * Help / policy content the chatbot answers from (RAG), in English, Hindi and Marathi.
 * Edit here; the service upserts it on startup (one document per key + language).
 * Hindi/Marathi use simple everyday words and keep common loanwords (बुकिंग, रेटिंग)
 * that workers actually use.
 */
export const KNOWLEDGE_LANGS = ["en", "hi", "mr"] as const;
export type KnowledgeLang = (typeof KNOWLEDGE_LANGS)[number];

interface Entry {
  key: string;
  tags: string[];
  text: Record<KnowledgeLang, { title: string; content: string }>;
}

const ENTRIES: Entry[] = [
  {
    key: "how-booking-works",
    tags: ["booking"],
    text: {
      en: {
        title: "How booking works",
        content:
          "A household finds a worker in Browse workers, opens their profile and sends a booking request with a date and a time slot. The worker can accept or decline. Once accepted the booking is confirmed; the worker marks it completed after the job. Households can cancel a booking while it is pending or accepted.",
      },
      hi: {
        title: "बुकिंग कैसे होती है",
        content:
          "घर वाले (household) 'वर्कर खोजें' में वर्कर ढूंढते हैं, उनकी प्रोफ़ाइल खोलते हैं और तारीख व समय (टाइम स्लॉट) के साथ बुकिंग रिक्वेस्ट भेजते हैं। वर्कर रिक्वेस्ट स्वीकार (accept) या मना (decline) कर सकता है। स्वीकार करने पर बुकिंग पक्की हो जाती है; काम पूरा होने के बाद वर्कर उसे 'पूरा हुआ' (completed) मार्क करता है। बुकिंग पेंडिंग या स्वीकार होने तक घर वाले उसे रद्द कर सकते हैं।",
      },
      mr: {
        title: "बुकिंग कसे होते",
        content:
          "घरमालक (household) 'कामगार शोधा' मध्ये कामगार शोधतात, त्यांची प्रोफाइल उघडतात आणि तारीख व वेळ (टाइम स्लॉट) देऊन बुकिंग विनंती पाठवतात. कामगार विनंती स्वीकारू (accept) किंवा नाकारू (decline) शकतो. स्वीकारल्यावर बुकिंग निश्चित होते; काम झाल्यावर कामगार ते 'पूर्ण' (completed) म्हणून मार्क करतो. बुकिंग प्रलंबित किंवा स्वीकारलेले असेपर्यंत घरमालक ते रद्द करू शकतात.",
      },
    },
  },
  {
    key: "booking-types",
    tags: ["booking", "hourly", "pricing"],
    text: {
      en: {
        title: "Booking types: one-time, recurring and hourly",
        content:
          "One-time bookings cover a single visit. Recurring bookings repeat daily, weekly or monthly. Hourly bookings are for short visits: choose the number of hours (0.5 to 12) and a start time, and the end time is worked out for you. Hourly bookings are billed at the worker's hourly rate at the time of booking, so the price stays fixed even if the worker changes their rate later. The estimated cost per visit is hours multiplied by the hourly rate. A worker must have an hourly rate set to accept hourly bookings.",
      },
      hi: {
        title: "बुकिंग के प्रकार: एक बार, नियमित (रिकरिंग) और घंटे के हिसाब से",
        content:
          "एक बार की बुकिंग में सिर्फ़ एक विज़िट होती है। नियमित (रिकरिंग) बुकिंग रोज़, हर हफ़्ते या हर महीने दोहराई जाती है। घंटे वाली (hourly) बुकिंग छोटे काम के लिए है: घंटे (0.5 से 12) और शुरू होने का समय चुनें, खत्म होने का समय अपने आप तय हो जाता है। घंटे वाली बुकिंग का पैसा बुकिंग के समय के वर्कर के घंटे के रेट से लगता है, इसलिए बाद में वर्कर रेट बदले तो भी कीमत वही रहती है। हर विज़िट का अनुमानित खर्च = घंटे × घंटे का रेट। घंटे वाली बुकिंग लेने के लिए वर्कर को अपना घंटे का रेट सेट करना ज़रूरी है।",
      },
      mr: {
        title: "बुकिंगचे प्रकार: एकदाच, नियमित (रिकरिंग) आणि तासावर",
        content:
          "एकदाच बुकिंगमध्ये फक्त एक भेट असते. नियमित (रिकरिंग) बुकिंग दररोज, दर आठवड्याला किंवा दर महिन्याला होते. तासावरचे (hourly) बुकिंग छोट्या कामासाठी आहे: तास (0.5 ते 12) आणि सुरू होण्याची वेळ निवडा, संपण्याची वेळ आपोआप ठरते. तासावरच्या बुकिंगचे पैसे बुकिंगच्या वेळच्या कामगाराच्या तासाच्या दराने लागतात, त्यामुळे नंतर दर बदलला तरी किंमत तीच राहते. प्रत्येक भेटीचा अंदाजे खर्च = तास × तासाचा दर. तासावरचे बुकिंग घेण्यासाठी कामगाराने आपला तासाचा दर सेट करणे आवश्यक आहे.",
      },
    },
  },
  {
    key: "time-slots",
    tags: ["booking", "time", "availability"],
    text: {
      en: {
        title: "Time slots and availability",
        content:
          "Every booking has a time slot: a start and end time for each visit, for example 09:00 to 11:00. You can pick a preset slot (morning 07:00-11:00, afternoon 12:00-16:00, evening 17:00-21:00) or set your own times. Workers set the days and slots they are available on their profile. A booking outside the worker's availability, or one that overlaps a booking the worker has already accepted, is not allowed, and the booking form shows the worker's busy times for the chosen day. A worker also can't accept two bookings that overlap.",
      },
      hi: {
        title: "टाइम स्लॉट और उपलब्धता",
        content:
          "हर बुकिंग का एक टाइम स्लॉट होता है: हर विज़िट का शुरू और खत्म होने का समय, जैसे सुबह 09:00 से 11:00। आप तय स्लॉट चुन सकते हैं (सुबह 07:00-11:00, दोपहर 12:00-16:00, शाम 17:00-21:00) या अपना समय डाल सकते हैं। वर्कर अपनी प्रोफ़ाइल में बताते हैं कि वे किन दिनों और किस समय काम कर सकते हैं। वर्कर की उपलब्धता से बाहर की बुकिंग, या ऐसी बुकिंग जो वर्कर की पहले से स्वीकार की गई बुकिंग से टकराती हो, नहीं हो सकती। बुकिंग फ़ॉर्म में चुने गए दिन के वर्कर के व्यस्त समय दिखते हैं। वर्कर एक ही समय की दो बुकिंग स्वीकार नहीं कर सकता।",
      },
      mr: {
        title: "टाइम स्लॉट आणि उपलब्धता",
        content:
          "प्रत्येक बुकिंगचा एक टाइम स्लॉट असतो: प्रत्येक भेटीची सुरू आणि संपण्याची वेळ, उदा. सकाळी 09:00 ते 11:00. तुम्ही ठरलेला स्लॉट निवडू शकता (सकाळ 07:00-11:00, दुपार 12:00-16:00, संध्याकाळ 17:00-21:00) किंवा स्वतःची वेळ टाकू शकता. कामगार आपल्या प्रोफाइलमध्ये कोणत्या दिवशी आणि कोणत्या वेळी काम करू शकतात ते सांगतात. कामगाराच्या उपलब्धतेबाहेरचे बुकिंग, किंवा कामगाराने आधीच स्वीकारलेल्या बुकिंगशी वेळ जुळणारे बुकिंग, करता येत नाही. बुकिंग फॉर्ममध्ये निवडलेल्या दिवशी कामगार कधी व्यस्त आहे ते दिसते. कामगार एकाच वेळेची दोन बुकिंग स्वीकारू शकत नाही.",
      },
    },
  },
  {
    key: "attendance-who-marks",
    tags: ["attendance"],
    text: {
      en: {
        title: "Attendance: who can mark it",
        content:
          "Only the owner (the household that made the booking) can mark attendance. For each day of an accepted or completed booking the owner marks the worker present or absent. Workers cannot mark their own attendance. Attendance cannot be recorded for future dates or for dates outside the booking's start and end dates.",
      },
      hi: {
        title: "हाज़िरी (अटेंडेंस): कौन लगा सकता है",
        content:
          "हाज़िरी सिर्फ़ मालिक (जिस घर ने बुकिंग की है) लगा सकता है। स्वीकार की गई या पूरी हुई बुकिंग के हर दिन के लिए मालिक वर्कर को हाज़िर (present) या ग़ैरहाज़िर (absent) मार्क करता है। वर्कर अपनी हाज़िरी खुद नहीं लगा सकता। आने वाली तारीखों के लिए, या बुकिंग की शुरू और खत्म तारीख के बाहर, हाज़िरी नहीं लग सकती।",
      },
      mr: {
        title: "हजेरी (अटेंडन्स): कोण लावू शकतो",
        content:
          "हजेरी फक्त मालक (ज्या घराने बुकिंग केले ते) लावू शकतो. स्वीकारलेल्या किंवा पूर्ण झालेल्या बुकिंगच्या प्रत्येक दिवसासाठी मालक कामगाराला हजर (present) किंवा गैरहजर (absent) मार्क करतो. कामगार स्वतःची हजेरी स्वतः लावू शकत नाही. पुढच्या तारखांसाठी, किंवा बुकिंगच्या सुरू आणि शेवटच्या तारखेबाहेर, हजेरी लावता येत नाही.",
      },
    },
  },
  {
    key: "attendance-owner-absent",
    tags: ["attendance", "worker"],
    text: {
      en: {
        title: "Attendance when the owner is not present",
        content:
          "If the owner was not at home to mark attendance, the worker can request attendance for that day and add a short note such as 'Owner not present'. The request appears for the owner, who approves it (the day becomes present) or rejects it (the day becomes absent). A worker cannot request a day that is already marked present, and can only have one open request per day.",
      },
      hi: {
        title: "जब मालिक घर पर न हो तब हाज़िरी",
        content:
          "अगर हाज़िरी लगाने के लिए मालिक घर पर नहीं था, तो वर्कर उस दिन की हाज़िरी के लिए रिक्वेस्ट भेज सकता है और छोटा सा नोट लिख सकता है, जैसे 'मालिक घर पर नहीं थे'। रिक्वेस्ट मालिक को दिखती है, जो उसे मंज़ूर करता है (दिन हाज़िर हो जाता है) या नामंज़ूर करता है (दिन ग़ैरहाज़िर हो जाता है)। जो दिन पहले से हाज़िर मार्क है उसके लिए रिक्वेस्ट नहीं भेज सकते, और एक दिन के लिए एक ही खुली रिक्वेस्ट हो सकती है।",
      },
      mr: {
        title: "मालक घरी नसताना हजेरी",
        content:
          "हजेरी लावण्यासाठी मालक घरी नसतील, तर कामगार त्या दिवसाच्या हजेरीसाठी विनंती पाठवू शकतो आणि छोटी नोंद लिहू शकतो, उदा. 'मालक घरी नव्हते'. विनंती मालकाला दिसते; मालक ती मंजूर करतो (दिवस हजर होतो) किंवा नामंजूर करतो (दिवस गैरहजर होतो). आधीच हजर मार्क असलेल्या दिवसासाठी विनंती पाठवता येत नाही, आणि एका दिवसासाठी एकच उघडी विनंती असू शकते.",
      },
    },
  },
  {
    key: "attendance-summary",
    tags: ["attendance", "hourly", "payments"],
    text: {
      en: {
        title: "Attendance summary and hourly pay",
        content:
          "Each booking shows a monthly attendance calendar with days present, days absent and open requests. For hourly bookings the summary also shows total hours worked and the amount due, calculated as the hours on each present day multiplied by the hourly rate. The owner can adjust the hours when marking a day present.",
      },
      hi: {
        title: "हाज़िरी का हिसाब और घंटे का पैसा",
        content:
          "हर बुकिंग में महीने का हाज़िरी कैलेंडर दिखता है, जिसमें हाज़िर दिन, ग़ैरहाज़िर दिन और खुली रिक्वेस्ट दिखती हैं। घंटे वाली बुकिंग में कुल काम के घंटे और बकाया रकम भी दिखती है: हर हाज़िर दिन के घंटे × घंटे का रेट। दिन को हाज़िर मार्क करते समय मालिक घंटे बदल सकता है।",
      },
      mr: {
        title: "हजेरीचा हिशोब आणि तासाचे पैसे",
        content:
          "प्रत्येक बुकिंगमध्ये महिन्याचे हजेरी कॅलेंडर दिसते, ज्यात हजर दिवस, गैरहजर दिवस आणि उघड्या विनंत्या दिसतात. तासावरच्या बुकिंगमध्ये एकूण कामाचे तास आणि देय रक्कम पण दिसते: प्रत्येक हजर दिवसाचे तास × तासाचा दर. दिवस हजर मार्क करताना मालक तास बदलू शकतो.",
      },
    },
  },
  {
    key: "reviews",
    tags: ["reviews"],
    text: {
      en: {
        title: "Reviews and ratings",
        content:
          "After a booking is marked completed the household is asked to rate the worker from 1 to 5 stars and can add a written comment. Each booking can be reviewed once. Reviews update the worker's average rating and feed their reliability score. Workers see their reviews under My reviews.",
      },
      hi: {
        title: "रिव्यू और रेटिंग",
        content:
          "बुकिंग पूरी होने के बाद घर वालों से वर्कर को 1 से 5 स्टार देने को कहा जाता है, और वे लिखकर राय भी दे सकते हैं। हर बुकिंग का एक ही बार रिव्यू हो सकता है। रिव्यू से वर्कर की औसत रेटिंग और भरोसेमंद स्कोर (reliability score) बदलता है। वर्कर अपने रिव्यू 'मेरे रिव्यू' में देख सकते हैं।",
      },
      mr: {
        title: "रिव्ह्यू आणि रेटिंग",
        content:
          "बुकिंग पूर्ण झाल्यावर घरमालकांना कामगाराला 1 ते 5 स्टार देण्यास सांगितले जाते, आणि ते लिहून मतही देऊ शकतात. प्रत्येक बुकिंगचा एकदाच रिव्ह्यू होऊ शकतो. रिव्ह्यूमुळे कामगाराची सरासरी रेटिंग आणि विश्वासार्हता गुण (reliability score) बदलतो. कामगार आपले रिव्ह्यू 'माझे रिव्ह्यू' मध्ये पाहू शकतात.",
      },
    },
  },
  {
    key: "complaints",
    tags: ["complaints", "safety"],
    text: {
      en: {
        title: "Complaints",
        content:
          "Households can file a complaint about a booking from the booking page. Describe what went wrong in as much detail as possible. Complaints are analysed for category and severity, reviewed by the SahaAI admin team, and move from open to reviewing to resolved. Serious complaints lower the worker's reliability score, and safety-related complaints are flagged to the admin team as urgent.",
      },
      hi: {
        title: "शिकायतें",
        content:
          "घर वाले बुकिंग पेज से किसी बुकिंग के बारे में शिकायत कर सकते हैं। जो गलत हुआ उसे जितना हो सके विस्तार से लिखें। शिकायत की श्रेणी और गंभीरता अपने आप जांची जाती है, SahaAI की एडमिन टीम उसे देखती है, और वह 'खुली' से 'जांच में' और फिर 'हल हुई' तक जाती है। गंभीर शिकायतों से वर्कर का भरोसेमंद स्कोर घटता है, और सुरक्षा से जुड़ी शिकायतें एडमिन टीम को तुरंत (urgent) दिखाई जाती हैं।",
      },
      mr: {
        title: "तक्रारी",
        content:
          "घरमालक बुकिंग पेजवरून बुकिंगबद्दल तक्रार करू शकतात. काय चुकले ते शक्य तितके सविस्तर लिहा. तक्रारीची श्रेणी आणि गांभीर्य आपोआप तपासले जाते, SahaAI ची ॲडमिन टीम ती पाहते, आणि ती 'उघडी' पासून 'तपासणीत' आणि मग 'सोडवली' पर्यंत जाते. गंभीर तक्रारींमुळे कामगाराचा विश्वासार्हता गुण कमी होतो, आणि सुरक्षिततेशी संबंधित तक्रारी ॲडमिन टीमला तातडीने (urgent) दाखवल्या जातात.",
      },
    },
  },
  {
    key: "reliability-score",
    tags: ["reliability", "workers"],
    text: {
      en: {
        title: "Reliability score",
        content:
          "Every worker has a reliability score from 0 to 100. It is 60 percent their average star rating and 40 percent their conduct record, which drops when reviews or complaints describe serious problems. Reviews that our fraud checks flag as likely fake are left out of the score. A higher score ranks the worker higher in search results.",
      },
      hi: {
        title: "भरोसेमंद स्कोर (Reliability score)",
        content:
          "हर वर्कर का 0 से 100 तक का भरोसेमंद स्कोर होता है। इसमें 60 प्रतिशत हिस्सा औसत स्टार रेटिंग का और 40 प्रतिशत व्यवहार के रिकॉर्ड का होता है, जो तब घटता है जब रिव्यू या शिकायतों में गंभीर समस्या बताई जाती है। जिन रिव्यू को हमारी जांच नकली (fake) मानती है, वे स्कोर में नहीं गिने जाते। ज़्यादा स्कोर वाले वर्कर खोज में ऊपर दिखते हैं।",
      },
      mr: {
        title: "विश्वासार्हता गुण (Reliability score)",
        content:
          "प्रत्येक कामगाराचा 0 ते 100 पर्यंत विश्वासार्हता गुण असतो. यात 60 टक्के भाग सरासरी स्टार रेटिंगचा आणि 40 टक्के वागणुकीच्या नोंदीचा असतो, जो रिव्ह्यू किंवा तक्रारींमध्ये गंभीर समस्या सांगितल्यावर कमी होतो. आमच्या तपासणीत बनावट (fake) वाटलेले रिव्ह्यू गुणात मोजले जात नाहीत. जास्त गुण असलेले कामगार शोधात वर दिसतात.",
      },
    },
  },
  {
    key: "cancellation",
    tags: ["cancellation", "policy"],
    text: {
      en: {
        title: "Cancellation policy",
        content:
          "A household can cancel a booking while it is pending or accepted. Workers can decline a pending request or, once accepted, contact the household to reschedule. Completed bookings cannot be cancelled. Please cancel as early as possible so the worker can take other jobs.",
      },
      hi: {
        title: "बुकिंग रद्द करने का नियम",
        content:
          "घर वाले बुकिंग पेंडिंग या स्वीकार होने तक उसे रद्द कर सकते हैं। वर्कर पेंडिंग रिक्वेस्ट को मना कर सकता है, या स्वीकार करने के बाद समय बदलने के लिए घर वालों से बात कर सकता है। पूरी हो चुकी बुकिंग रद्द नहीं हो सकती। कृपया जितनी जल्दी हो सके रद्द करें ताकि वर्कर दूसरा काम ले सके।",
      },
      mr: {
        title: "बुकिंग रद्द करण्याचा नियम",
        content:
          "घरमालक बुकिंग प्रलंबित किंवा स्वीकारलेले असेपर्यंत ते रद्द करू शकतात. कामगार प्रलंबित विनंती नाकारू शकतो, किंवा स्वीकारल्यानंतर वेळ बदलण्यासाठी घरमालकांशी बोलू शकतो. पूर्ण झालेले बुकिंग रद्द करता येत नाही. कृपया शक्य तितक्या लवकर रद्द करा म्हणजे कामगार दुसरे काम घेऊ शकेल.",
      },
    },
  },
  {
    key: "finding-workers",
    tags: ["search", "workers", "recommendations"],
    text: {
      en: {
        title: "Finding the right worker",
        content:
          "In Browse workers you can filter by service type (maid, cook, babysitter, caregiver or driver), city, minimum years of experience and maximum hourly rate. The 'Recommended for you' row learns from the workers you open, book and rate, and also makes room for new workers. You can also ask the SahaAI assistant to recommend a worker, for example 'a cook in Pune who knows North Indian food', in English, Hindi or Marathi.",
      },
      hi: {
        title: "सही वर्कर कैसे ढूंढें",
        content:
          "'वर्कर खोजें' में आप सेवा (मेड, कुक, बेबीसिटर, केयरगिवर या ड्राइवर), शहर, कम से कम अनुभव के साल और ज़्यादा से ज़्यादा घंटे का रेट चुनकर खोज सकते हैं। 'आपके लिए सुझाव' वाली लाइन उन वर्करों से सीखती है जिन्हें आप खोलते, बुक करते और रेटिंग देते हैं, और नए वर्करों को भी मौका देती है। आप SahaAI असिस्टेंट से हिंदी, मराठी या अंग्रेज़ी में भी वर्कर पूछ सकते हैं, जैसे 'पुणे में उत्तर भारतीय खाना बनाने वाला कुक'।",
      },
      mr: {
        title: "योग्य कामगार कसा शोधावा",
        content:
          "'कामगार शोधा' मध्ये तुम्ही सेवा (मोलकरीण, स्वयंपाकी, बेबीसिटर, केअरगिव्हर किंवा ड्रायव्हर), शहर, किमान अनुभवाची वर्षे आणि जास्तीत जास्त तासाचा दर निवडून शोधू शकता. 'तुमच्यासाठी सुचवलेले' ही ओळ तुम्ही उघडलेल्या, बुक केलेल्या आणि रेटिंग दिलेल्या कामगारांवरून शिकते, आणि नवीन कामगारांनाही संधी देते. तुम्ही SahaAI असिस्टंटला मराठी, हिंदी किंवा इंग्रजीत कामगार विचारू शकता, उदा. 'पुण्यात उत्तर भारतीय स्वयंपाक करणारा स्वयंपाकी'.",
      },
    },
  },
  {
    key: "worker-profile",
    tags: ["workers", "profile", "availability"],
    text: {
      en: {
        title: "Setting up a worker profile",
        content:
          "Workers create a profile with their service type, skills, short bio, years of experience, hourly rate, city, area and the days and time slots they are available. The bio can be written in Hindi, Marathi or English. Complete profiles with a clear bio and an hourly rate appear higher in searches and can receive hourly bookings. Profile changes are searchable within moments.",
      },
      hi: {
        title: "वर्कर प्रोफ़ाइल कैसे बनाएं",
        content:
          "वर्कर अपनी प्रोफ़ाइल में सेवा, हुनर (skills), छोटा परिचय (bio), अनुभव के साल, घंटे का रेट, शहर, इलाका और किन दिनों व किस समय वे काम कर सकते हैं, यह भरते हैं। परिचय हिंदी, मराठी या अंग्रेज़ी में लिख सकते हैं। साफ़ परिचय और घंटे के रेट वाली पूरी प्रोफ़ाइल खोज में ऊपर दिखती है और घंटे वाली बुकिंग भी ले सकती है। प्रोफ़ाइल में बदलाव कुछ ही पलों में खोज में दिखने लगते हैं।",
      },
      mr: {
        title: "कामगार प्रोफाइल कशी बनवावी",
        content:
          "कामगार आपल्या प्रोफाइलमध्ये सेवा, कौशल्ये (skills), छोटी ओळख (bio), अनुभवाची वर्षे, तासाचा दर, शहर, भाग आणि कोणत्या दिवशी व कोणत्या वेळी काम करू शकतात ते भरतात. ओळख मराठी, हिंदी किंवा इंग्रजीत लिहू शकता. स्पष्ट ओळख आणि तासाचा दर असलेली पूर्ण प्रोफाइल शोधात वर दिसते आणि तासावरचे बुकिंगही घेऊ शकते. प्रोफाइलमधील बदल काही क्षणांत शोधात दिसू लागतात.",
      },
    },
  },
  {
    key: "payments",
    tags: ["payments", "razorpay", "salary"],
    text: {
      en: {
        title: "Paying a worker (Razorpay or cash)",
        content:
          "Households pay salaries inside SahaAI with Razorpay: open the booking, go to the Salary panel and tap Pay. The amount is the balance due for that month, worked out from attendance, and you can pay with UPI, card, netbanking or a wallet. The payment shows as Paid for both you and the worker as soon as Razorpay confirms it. If you paid in cash, tap Record cash payment so the balance stays correct. Workers see every payment under Earnings. Paying from the chat isn't possible, but the assistant can show what is due.",
      },
      hi: {
        title: "वर्कर को भुगतान (Razorpay या नकद)",
        content:
          "घर वाले SahaAI में Razorpay से तनख़्वाह देते हैं: बुकिंग खोलें, तनख़्वाह वाले हिस्से में जाकर भुगतान करें दबाएं। रकम उस महीने की बाक़ी तनख़्वाह होती है, जो हाज़िरी से निकलती है। आप UPI, कार्ड, नेटबैंकिंग या वॉलेट से दे सकते हैं। Razorpay से पुष्टि होते ही आपको और वर्कर दोनों को भुगतान हुआ दिखता है। नकद दिया हो तो नकद भुगतान दर्ज करें दबाएं, ताकि हिसाब सही रहे। वर्कर अपने सभी भुगतान कमाई वाले पेज पर देखते हैं। चैट से भुगतान नहीं हो सकता, पर असिस्टेंट बाक़ी रकम बता सकता है।",
      },
      mr: {
        title: "कामगाराला पैसे देणे (Razorpay किंवा रोख)",
        content:
          "घरमालक SahaAI मध्ये Razorpay ने पगार देतात: बुकिंग उघडा, पगार विभागात जाऊन भरा दाबा. रक्कम त्या महिन्याचा बाकी पगार असते, जो हजेरीवरून ठरतो. तुम्ही UPI, कार्ड, नेटबँकिंग किंवा वॉलेटने देऊ शकता. Razorpay ने पुष्टी करताच तुम्हाला आणि कामगाराला पेमेंट झाले असे दिसते. रोख दिले असल्यास रोख पेमेंट नोंदवा दाबा, म्हणजे हिशोब बरोबर राहतो. कामगार सर्व पेमेंट कमाई पेजवर पाहतात. चॅटमधून पैसे भरता येत नाहीत, पण असिस्टंट बाकी रक्कम सांगू शकतो.",
      },
    },
  },
  {
    key: "salary",
    tags: ["salary", "attendance", "payments"],
    text: {
      en: {
        title: "How salary is calculated from attendance",
        content:
          "Every booking has an agreed salary that the worker sees before accepting: per hour, per visit, or a monthly salary for repeating bookings. It is worked out live from attendance and updates the moment the owner marks a day. Per visit: each present day earns the visit amount. Per hour: the hours of each present day times the rate. Monthly: one day is worth the monthly salary divided by the scheduled days in that month. The first paid leaves in a month are paid, and further absences are deducted day by day. Days not marked yet aren't paid until they are marked present. The Salary panel and the Earnings page show the amount earned so far, the projected total for the month, payments and the balance due. Once the worker accepts, the salary can't be changed.",
      },
      hi: {
        title: "हाज़िरी से तनख़्वाह का हिसाब",
        content:
          "हर बुकिंग की तनख़्वाह पहले से तय होती है और वर्कर उसे स्वीकार करने से पहले देखता है: प्रति घंटा, प्रति विज़िट, या दोहराने वाली बुकिंग में महीने की तनख़्वाह। हिसाब हाज़िरी से लाइव होता है और मालिक के दिन मार्क करते ही बदल जाता है। प्रति विज़िट: हर हाज़िर दिन का तय पैसा। प्रति घंटा: हर हाज़िर दिन के घंटे × रेट। महीने की तनख़्वाह: एक दिन का पैसा = महीने की तनख़्वाह ÷ उस महीने के काम के दिन। महीने की पगार वाली छुट्टियों का पैसा मिलता है, उससे ज़्यादा ग़ैरहाज़िरी पर रोज़ के हिसाब से कटौती होती है। जो दिन अभी मार्क नहीं हुए, उनका पैसा हाज़िर मार्क होने पर ही जुड़ता है। तनख़्वाह वाले हिस्से और कमाई वाले पेज पर अब तक की कमाई, महीने का अनुमान, भुगतान और बाक़ी रकम दिखती है। वर्कर के स्वीकार करने के बाद तनख़्वाह बदली नहीं जा सकती।",
      },
      mr: {
        title: "हजेरीवरून पगाराचा हिशोब",
        content:
          "प्रत्येक बुकिंगचा पगार आधीच ठरलेला असतो आणि कामगार स्वीकारण्याआधी तो पाहतो: तासाला, प्रत्येक भेटीला, किंवा पुन्हा पुन्हा होणाऱ्या बुकिंगसाठी महिन्याचा पगार. हिशोब हजेरीवरून लाइव्ह होतो आणि मालकाने दिवस नोंदवताच बदलतो. प्रत्येक भेटीला: प्रत्येक हजर दिवसाचे ठरलेले पैसे. तासाला: प्रत्येक हजर दिवसाचे तास × दर. महिन्याचा पगार: एका दिवसाचे पैसे = महिन्याचा पगार ÷ त्या महिन्यातील कामाचे दिवस. महिन्याच्या पगारी रजांचे पैसे मिळतात, त्यापेक्षा जास्त गैरहजेरीवर रोजच्या हिशोबाने कपात होते. ज्या दिवसांची नोंद अजून झाली नाही, त्यांचे पैसे हजर नोंदवल्यावरच जोडले जातात. पगार विभागात आणि कमाई पेजवर आतापर्यंतची कमाई, महिन्याचा अंदाज, पेमेंट आणि बाकी रक्कम दिसते. कामगाराने स्वीकारल्यानंतर पगार बदलता येत नाही.",
      },
    },
  },
  {
    key: "accounts-security",
    tags: ["account", "security"],
    text: {
      en: {
        title: "Accounts and security",
        content:
          "Sign up as a household (I need help) or as a worker (I offer services). Log in with your email and password. Never share your password. Admin accounts are created by the SahaAI team only and cannot be created through public signup.",
      },
      hi: {
        title: "अकाउंट और सुरक्षा",
        content:
          "घर वाले के रूप में ('मुझे मदद चाहिए') या वर्कर के रूप में ('मैं काम करता/करती हूँ') साइन अप करें। अपने ईमेल और पासवर्ड से लॉग इन करें। अपना पासवर्ड कभी किसी को न बताएं। एडमिन अकाउंट सिर्फ़ SahaAI टीम बनाती है, आम साइन अप से नहीं बन सकते।",
      },
      mr: {
        title: "खाते आणि सुरक्षितता",
        content:
          "घरमालक म्हणून ('मला मदत हवी आहे') किंवा कामगार म्हणून ('मी काम करतो/करते') साइन अप करा. तुमच्या ईमेल आणि पासवर्डने लॉग इन करा. तुमचा पासवर्ड कधीही कोणालाही सांगू नका. ॲडमिन खाती फक्त SahaAI टीम बनवते, सामान्य साइन अपमधून बनवता येत नाहीत.",
      },
    },
  },
  {
    key: "language",
    tags: ["language", "account"],
    text: {
      en: {
        title: "Using SahaAI in Hindi or Marathi",
        content:
          "SahaAI works in English, Hindi and Marathi. You choose a language when you first open the app or when you register, and you can change it any time from the language button at the top of the screen. The assistant replies in the language you write in, and you can also tap the speaker button to hear a reply read aloud.",
      },
      hi: {
        title: "SahaAI को हिंदी या मराठी में इस्तेमाल करना",
        content:
          "SahaAI अंग्रेज़ी, हिंदी और मराठी में चलता है। ऐप पहली बार खोलते समय या रजिस्टर करते समय भाषा चुनें, और ऊपर दिए भाषा बटन से कभी भी बदल सकते हैं। असिस्टेंट उसी भाषा में जवाब देता है जिसमें आप लिखते हैं, और आप स्पीकर बटन दबाकर जवाब सुन भी सकते हैं।",
      },
      mr: {
        title: "SahaAI मराठी किंवा हिंदीत वापरणे",
        content:
          "SahaAI इंग्रजी, हिंदी आणि मराठीत चालते. ॲप पहिल्यांदा उघडताना किंवा नोंदणी करताना भाषा निवडा, आणि वरच्या भाषा बटणाने कधीही बदलू शकता. असिस्टंट तुम्ही ज्या भाषेत लिहिता त्याच भाषेत उत्तर देतो, आणि स्पीकर बटण दाबून उत्तर ऐकूही शकता.",
      },
    },
  },
];

export interface KnowledgeSeed {
  key: string;
  lang: KnowledgeLang;
  title: string;
  content: string;
  tags: string[];
}

/** One document per (key, language). */
export const KNOWLEDGE_DOCS: KnowledgeSeed[] = ENTRIES.flatMap((e) =>
  KNOWLEDGE_LANGS.map((lang) => ({ key: e.key, lang, tags: e.tags, ...e.text[lang] })),
);

/** English titles of the built-in docs (used to clean up copies seeded before keys existed). */
export const BUILTIN_EN_TITLES = ENTRIES.map((e) => e.text.en.title);
