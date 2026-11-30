import type { SeedSubject } from '../curriculum';

/**
 * CBSE · Class 10 — Hindi, both of the courses CBSE examines at Class 10, for
 * the 2026-27 session: the board examination of 2027.
 *
 * Written from CBSE's own 2026-27 documents, listed on
 * cbseacademic.nic.in/curriculum_2027.html (Secondary Curriculum Part 1, Class X,
 * Languages):
 *
 *   - Hindi Course A   Hindi Course-A (002), Class X 2026-27 — "हिंदी पाठ्यक्रम-अ"
 *                      cbseacademic.nic.in/web_material/CurriculumMain27/SecPart1/Hindi_A_SecP1_2026-27.pdf
 *                      with NCERT's Kshitij Bhag 2 and Kritika Bhag 2, Reprint 2026-27
 *                      ncert.nic.in/textbook/pdf/jhks1ps.pdf, jhkr1ps.pdf (contents)
 *   - Hindi Course B   Hindi Course-B (085), Class X 2026-27 — "हिंदी पाठ्यक्रम-ब"
 *                      cbseacademic.nic.in/web_material/CurriculumMain27/SecPart1/Hindi_B_SecP1_2026-27.pdf
 *                      with NCERT's Sparsh Bhag 2 and Sanchayan Bhag 2, Reprint 2026-27
 *                      ncert.nic.in/textbook/pdf/jhsp1ps.pdf, jhsy1ps.pdf (contents)
 *
 * A school teaches ONE of the two courses, so both live under one subject,
 * each course's divisions as units of their own, prefixed with the course. A
 * school teaching Course B gives its teacher the Course B units, and unticks
 * Course A's topics in its curriculum. UNITS are each course's printed khands
 * in printed order: क Apathit Bodh (Reading), ख Vyavaharik Vyakaran (Grammar),
 * ग the textbook and its supplementary reader (one unit per book), घ
 * Rachnatmak Lekhan (Writing). CHAPTERS are the books' lessons and poems, the
 * grammar topics the syllabus names, and the writing tasks the exam sets.
 * SUB-TOPICS are what one question on that topic asks: a lesson's theme,
 * characters, message and style; a grammar topic's kinds; a writing task's
 * marking points. Listening and speaking (shravan-vachan), the portfolio and
 * every other internal assessment are left out.
 *
 * NAMES are romanised Hindi first, because a slug keeps only a–z and 0–9 and a
 * name in Devanagari alone would slug to nothing. Every unit and topic carries
 * its Devanagari in parentheses, but one: "Ab Kahan Doosre ke Dukh se Dukhi
 * Hone Wale" is too long to carry it. A sub-topic carries Devanagari only when
 * it names a grammar term or a titled part of the text. The book units write
 * "भाग २" with a Devanagari numeral: an Arabic 2 there would survive into the
 * slug and make it "...-part-2-2".
 *
 * Judgement calls, each a place this file is not a transcription:
 *
 *   - Course A's grammar for 2026-27 is four topics: rachna ke aadhar par vakya
 *     bhed, vachya, pad parichay and alankar — arthalankar only (upma, roopak,
 *     utpreksha, atishayokti, manvikaran). Ras, set in earlier years, is not in
 *     this year's specification and is not here.
 *   - Both documents end with a list of lessons "from which no question will
 *     be asked" (Kshitij: Dev, Girija Kumar Mathur, Rituraj, Mahavir Prasad
 *     Dwivedi, Sarveshwar Dayal Saxena; Kritika: Ehi Thaiyan Jhulni Herani Ho
 *     Rama, George Pancham ki Naak; Sparsh: Bihari, Mahadevi Verma, Chekhov's
 *     Girgit). The Reprint 2026-27 books no longer print any of them, so each
 *     book unit here is that book's contents, whole. Sanchayan is unchanged.
 *   - Kshitij's chapters 4 (Nirala) and 5 (Nagarjun) each print two poems with
 *     titles of their own; each poem is a topic, since a question asks about
 *     one, so Kshitij's 12 chapters are 14 topics. Surdas's four pads stay one
 *     topic, a sub-topic per pad, and Patjhar mein Tooti Pattiyan's two prose
 *     parts one topic, a sub-topic or two per part.
 *   - Writing is the tasks the Class X exam specification sets, each "or"
 *     alternative its own topic: Course A — anuchchhed, patra (formal or
 *     informal), swavritt or e-mail, vigyapan or sandesh; Course B — anuchchhed,
 *     a formal patra, soochna, vigyapan, e-mail or laghukatha. Each document's
 *     general "Rachnatmak Abhivyakti" section also describes tasks the exam
 *     does not set (Course A: samvad, laghukatha, soochna; Course B: chitra
 *     varnan, samvad); those are not here.
 *   - Course A's Reading sets an unseen prose passage and an unseen poem;
 *     Course B's sets two unseen prose passages and no poem, so it is one topic.
 */
export const CBSE_TEN_HINDI: SeedSubject[] = [
  // ─────────────────────────────── Hindi (002 · 085) ───────────────────────────────
  {
    name: 'Hindi',
    units: [
      // ─────────── Hindi Course A (002) ───────────
      {
        name: 'Course A - Reading (अपठित बोध)',
        chapters: [
          {
            name: 'Apathit Gadyansh (अपठित गद्यांश)',
            subtopics: [
              'Kendriya bhav aur mukhya vichar',
              'Tathyatmak bodh aur jankari',
              'Anuman aur nishkarsh',
              'Prasang ke anusar shabdarth',
              'Vishleshan aur chintan',
              'Uchit sheershak',
            ],
          },
          {
            name: 'Apathit Kavyansh (अपठित काव्यांश)',
            subtopics: [
              'Kavyansh ka kendriya bhav',
              'Panktiyon ka arth aur bhav',
              'Kavi ka sandesh',
              'Shabdarth, pratik aur bimb',
              'Kavya saundarya ki sarahna',
              'Uchit sheershak',
            ],
          },
        ],
      },
      {
        name: 'Course A - Grammar (व्यावहारिक व्याकरण)',
        chapters: [
          {
            name: 'Rachna ke Aadhar par Vakya Bhed (रचना के आधार पर वाक्य भेद)',
            subtopics: [
              'Saral vakya (सरल वाक्य)',
              'Sanyukt vakya (संयुक्त वाक्य)',
              'Mishra vakya (मिश्र वाक्य)',
              'Ashrit upvakya ke bhed (आश्रित उपवाक्य)',
              'Vakya roopantaran (वाक्य रूपांतरण)',
            ],
          },
          {
            name: 'Vachya (वाच्य)',
            subtopics: [
              'Kartri vachya (कर्तृवाच्य)',
              'Karm vachya (कर्मवाच्य)',
              'Bhav vachya (भाववाच्य)',
              'Vachya ki pehchan',
              'Vachya parivartan (वाच्य परिवर्तन)',
            ],
          },
          {
            name: 'Pad Parichay (पद परिचय)',
            subtopics: [
              'Sangya ka pad parichay (संज्ञा)',
              'Sarvanam ka pad parichay (सर्वनाम)',
              'Visheshan ka pad parichay (विशेषण)',
              'Kriya ka pad parichay (क्रिया)',
              'Kriyavisheshan ka pad parichay (क्रियाविशेषण)',
              'Anya avyayon ka pad parichay (अव्यय)',
            ],
          },
          {
            name: 'Alankar (अलंकार)',
            subtopics: [
              'Upma alankar (उपमा)',
              'Roopak alankar (रूपक)',
              'Utpreksha alankar (उत्प्रेक्षा)',
              'Atishayokti alankar (अतिशयोक्ति)',
              'Manvikaran alankar (मानवीकरण)',
            ],
          },
        ],
      },
      {
        name: 'Course A - Kshitij Part 2 (क्षितिज भाग २)',
        chapters: [
          {
            name: 'Surdas ke Pad (सूरदास के पद)',
            subtopics: [
              'Uddhav par gopiyon ka vyangya (ऊधौ, तुम हौ अति बड़भागी)',
              'Gopiyon ki virah vedna (मन की मन ही माँझ रही)',
              'Krishna ke prati ananya prem (हमारैं हरि हारिल की लकरी)',
              'Rajdharm aur Krishna par vyangya (हरि हैं राजनीति पढ़ि आए)',
              'Yog sandesh banam prem marg',
              'Braj bhasha, vagvidagdhata aur alankar',
            ],
          },
          {
            name: 'Ram-Lakshman-Parshuram Samvad (राम-लक्ष्मण-परशुराम संवाद)',
            subtopics: [
              'Shiv dhanush bhang aur Parshuram ka krodh',
              'Lakshman ki vyangyokti aur nirbhikta',
              'Ram ki vinamrata aur shalinta',
              'Parshuram ka atmaprashansi swabhav',
              'Shoorveer ki pehchan',
              'Awadhi bhasha, doha-chaupai aur alankar',
            ],
          },
          {
            name: 'Aatmkathya (आत्मकथ्य)',
            subtopics: [
              'Aatmkatha na likhne ke kaaran',
              'Kavi ke jeevan ki vyatha aur abhav',
              'Priya ki madhur smritiyan',
              'Saralta aur vinamrata ka bhav',
              'Chhayavadi shaili, pratik aur bimb',
            ],
          },
          {
            name: 'Utsah (उत्साह)',
            subtopics: [
              'Badal se garajne ka aahvan',
              'Badal: kranti aur navnirman ka pratik',
              'Vikal-unman jan ki peeda aur rahat',
              'Aahvan geet: bhasha, bimb aur pratik',
            ],
          },
          {
            name: 'Att Nahin Rahi Hai (अट नहीं रही है)',
            subtopics: [
              'Phagun ki vyapak shobha',
              'Phagun ka manvikaran',
              'Kavi ke man par phagun ka prabhav',
              'Bhasha, bimb aur alankar',
            ],
          },
          {
            name: 'Yah Danturit Muskaan (यह दंतुरित मुसकान)',
            subtopics: [
              'Shishu ki muskaan ka saundarya',
              'Shishu ki muskaan se kavi ke man mein parivartan',
              'Kavi ka pravas aur maa ki bhoomika',
              'Vatsalya bhav aur bimb yojana',
            ],
          },
          {
            name: 'Fasal (फसल)',
            subtopics: [
              'Fasal: nadiyon, mitti aur shram ka yog',
              'Kisan ke haathon ke shram ki mahima',
              'Prakriti ke tatvon ka yogdan',
              'Prashnatmak shaili aur sandesh',
            ],
          },
          {
            name: 'Sangatkar (संगतकार)',
            subtopics: [
              'Sangatkar ki bhoomika aur mahattva',
              'Mukhya gayak ka sahara aur saath',
              'Aawaz ki hichak: vifalta nahin, manushyata',
              'Nepathya ke sahyogiyon ka samman',
              'Bhasha, bimb aur pratik',
            ],
          },
          {
            name: 'Netaji ka Chashma (नेताजी का चश्मा)',
            subtopics: [
              'Kasbe ke chauraahe par Netaji ki moorti',
              'Haldar sahab ki jigyasa aur samvedna',
              'Captain chashmewale ki deshbhakti',
              'Sarkande ka chashma aur kahani ka ant',
              'Deshbhakti: bade-chhote sab ka yogdan',
              'Bhasha shaili aur vyangya',
            ],
          },
          {
            name: 'Balgobin Bhagat (बालगोबिन भगत)',
            subtopics: [
              'Balgobin Bhagat ka vyaktitva aur rahan-sahan',
              'Sangeet sadhna aur Kabir ke pad',
              'Putra ki mrityu par atma-paramatma ka darshan',
              'Putravadhu ka punarvivah aur rudhiyon ka virodh',
              'Ganga snan, niyam palan aur antim samay',
              'Rekhachitra shaili aur bhasha',
            ],
          },
          {
            name: 'Lakhnavi Andaaz (लखनवी अंदाज़)',
            subtopics: [
              'Rail ke dibbe mein navab sahab se bhent',
              'Kheera kaatne, sajane aur soonghne ka prasang',
              'Navabi dikhave aur saamanti soch par vyangya',
              'Lekhak ka nishkarsh: bina ghatna ki kahani',
              'Vyangyatmak shaili aur bhasha',
            ],
          },
          {
            name: 'Ek Kahani Yah Bhi (एक कहानी यह भी)',
            subtopics: [
              'Pita ka vyaktitva aur shakki swabhav',
              'Maa ka tyag aur sahanasheelta',
              'Pita se takrav aur lekhika ki heenbhavna',
              'Sheela Agrawal ka prabhav',
              'Swatantrata andolan mein bhagidari',
              'Aatmakathyatmak shaili aur bhasha',
            ],
          },
          {
            name: 'Naubatkhane mein Ibadat (नौबतखाने में इबादत)',
            subtopics: [
              'Bismillah Khan ka bachpan aur riyaz',
              'Shehnai: mangal dhvani aur reed',
              'Kashi ki sanskriti aur dharmik sauhard',
              'Muharram, Kulsum ki kachauriyan aur Balaji mandir',
              'Saadgi, vinamrata aur sur ki ibadat',
              'Vyaktichitra shaili aur bhasha',
            ],
          },
          {
            name: 'Sanskriti (संस्कृति)',
            subtopics: [
              'Sabhyata aur sanskriti ka antar',
              'Aag aur sui-dhaage ke aavishkar',
              'Sanskrit vyakti: Newton aur Siddharth',
              'Manav kalyan hi sanskriti; asanskriti ki pehchan',
              'Vicharatmak nibandh shaili aur tark',
            ],
          },
        ],
      },
      {
        name: 'Course A - Kritika Part 2 (कृतिका भाग २)',
        chapters: [
          {
            name: 'Mata ka Anchal (माता का अँचल)',
            subtopics: [
              'Bholanath aur pita ka sneh',
              'Maa ka vatsalya aur dulaar',
              'Bachpan ke khel aur gramin parivesh',
              'Saanp ka dar aur maa ke aanchal ki sharan',
              'Aanchalik bhasha aur shaili',
            ],
          },
          {
            name: 'Sana Sana Hath Jodi (साना-साना हाथ जोड़ि)',
            subtopics: [
              'Gangtok se Yumthang ki yatra',
              'Himalaya ka prakritik saundarya',
              'Pahadi shramikon aur striyon ka sangharsh',
              'Sikkim ki sanskriti, aastha aur Jitan',
              'Paryavaran pradooshan aur prakriti ka sanrakshan',
              'Yatra vritant shaili aur bhasha',
            ],
          },
          {
            name: 'Main Kyon Likhta Hoon (मैं क्यों लिखता हूँ?)',
            subtopics: [
              'Lekhan ki aantarik vivashta',
              'Lekhan ke bahari kaaran',
              'Anubhav aur anubhuti ka antar',
              'Hiroshima ka anubhav aur kavita ka janm',
              'Vicharatmak nibandh shaili aur bhasha',
            ],
          },
        ],
      },
      {
        name: 'Course A - Writing (रचनात्मक लेखन)',
        chapters: [
          {
            name: 'Anuchchhed Lekhan (अनुच्छेद लेखन)',
            subtopics: [
              'Sanket binduon ka vistar',
              'Poornata aur kramabaddhata',
              'Vishay-kendrit lekhan',
              'Samasikta aur shabd seema',
            ],
          },
          {
            name: 'Patra Lekhan (पत्र लेखन)',
            subtopics: [
              'Aupcharik patra ka praroop',
              'Anaupcharik patra ka praroop',
              'Sanbodhan, abhivadan aur samapan',
              'Vishay vastu: anurodh, shikayat aur sujhav',
              'Saral, spasht aur sankshipt bhasha',
            ],
          },
          {
            name: 'Swavritt Lekhan (स्ववृत्त लेखन)',
            subtopics: [
              'Swavritt ka praroop',
              'Vyaktigat vivaran aur shaikshik yogyata',
              'Anubhav, abhiruchiyan aur anya yogyata',
              'Rikti ke anuroop prastuti aur gopniyata',
            ],
          },
          {
            name: 'Email Lekhan (ई-मेल लेखन)',
            subtopics: [
              'Aupcharik email ka praroop',
              'Vishay se sambaddhta',
              'Sankshipt, spasht aur saargarbhit vishay vastu',
              'Shishtachar aur aupcharikta ka nirvah',
            ],
          },
          {
            name: 'Vigyapan Lekhan (विज्ञापन लेखन)',
            subtopics: [
              'Vigyapit vastu ke vishisht gun',
              'Aakarshak lekhan shaili',
              'Prastuti mein nayapan',
              'Nare (slogan) ka upyog',
            ],
          },
          {
            name: 'Sandesh Lekhan (संदेश लेखन)',
            subtopics: [
              'Shubhkamna sandesh',
              'Parv-tyohar ke sandesh',
              'Vishesh avsaron ke sandesh',
              'Sankshipt, saargarbhit aur rachnatmak prastuti',
            ],
          },
        ],
      },

      // ─────────── Hindi Course B (085) ───────────
      {
        name: 'Course B - Reading (अपठित बोध)',
        chapters: [
          {
            name: 'Apathit Gadyansh (अपठित गद्यांश)',
            subtopics: [
              'Kendriya bhav aur mukhya vichar',
              'Tathyatmak bodh aur jankari',
              'Anuman aur nishkarsh',
              'Prasang ke anusar shabdarth',
              'Vishleshan aur chintan',
              'Uchit sheershak',
            ],
          },
        ],
      },
      {
        name: 'Course B - Grammar (व्यावहारिक व्याकरण)',
        chapters: [
          {
            name: 'Padbandh (पदबंध)',
            subtopics: [
              'Pad aur padbandh ka antar',
              'Sangya padbandh (संज्ञा पदबंध)',
              'Sarvanam padbandh (सर्वनाम पदबंध)',
              'Visheshan padbandh (विशेषण पदबंध)',
              'Kriya padbandh (क्रिया पदबंध)',
              'Kriyavisheshan padbandh (क्रियाविशेषण पदबंध)',
            ],
          },
          {
            name: 'Rachna ke Aadhar par Vakya Roopantaran (वाक्य रूपांतरण)',
            subtopics: [
              'Saral, sanyukt aur mishra vakya ki pehchan',
              'Saral vakya se sanyukt vakya',
              'Saral vakya se mishra vakya',
              'Sanyukt aur mishra vakya ka paraspar roopantaran',
              'Upvakya aur yojakon ka prayog',
            ],
          },
          {
            name: 'Samas (समास)',
            subtopics: [
              'Samas aur samas vigrah (समास विग्रह)',
              'Avyayibhav samas (अव्ययीभाव)',
              'Tatpurush samas (तत्पुरुष)',
              'Karmadharay samas (कर्मधारय)',
              'Dvigu samas (द्विगु)',
              'Dvandva samas (द्वंद्व)',
              'Bahuvrihi samas (बहुव्रीहि)',
            ],
          },
          {
            name: 'Muhavare (मुहावरे)',
            subtopics: [
              'Muhavaron ka arth',
              'Vakya mein muhavaron ka prayog',
              'Prasang ke anuroop muhavara chayan',
            ],
          },
        ],
      },
      {
        name: 'Course B - Sparsh Part 2 (स्पर्श भाग २)',
        chapters: [
          {
            name: 'Kabir ki Saakhi (कबीर की साखी)',
            subtopics: [
              'Madhur vani ka mahattva',
              'Ghat-ghat mein Ishwar ka vaas',
              'Ahankar ka tyag aur gyan ka deepak',
              'Virah vedna aur bhakt ki vyakulta',
              'Nindak ko nikat rakhna',
              'Prem ka ek akshar: pothi gyan se badhkar',
              'Sadhukkadi bhasha aur doha shaili',
            ],
          },
          {
            name: 'Meera ke Pad (मीरा के पद)',
            subtopics: [
              'Hari se jan ki peer harne ki vinti',
              'Bhakt-rakshak Krishna: Draupadi, Prahlad, Gajraj',
              'Chakar banne ki abhilasha',
              'Krishna ke roop ka varnan',
              'Rajasthani-Braj bhasha aur geyata',
            ],
          },
          {
            name: 'Manushyata (मनुष्यता)',
            subtopics: [
              'Manushya vahi jo manushya ke liye mare',
              'Udarta ke udaharan: Dadhichi, Karn, Rantidev, Shibi',
              'Sahanubhuti aur paraspar sahyog',
              'Abhimaan ka tyag',
              'Vishwa bandhutva aur ekta',
              'Prernatmak shaili aur bhasha',
            ],
          },
          {
            name: 'Parvat Pradesh mein Pavas (पर्वत प्रदेश में पावस)',
            subtopics: [
              'Varsha mein parvatiya prakriti ka badalta roop',
              'Talab rupi darpan mein parvat ka pratibimb',
              'Jharnon aur vrikshon ka manvikaran',
              'Baadal, dhund aur Indra ka indrajaal',
              'Bimb yojana aur alankar',
            ],
          },
          {
            name: 'Top (तोप)',
            subtopics: [
              'Company Bagh ki top: viraasat ka pratik',
              'Top ka ateet aur angrezi daman',
              'Aaj ki top: bachchon aur chidiyon ka khel',
              'Daman ki shakti ka ant nishchit hai',
              'Bhasha aur vyangya',
            ],
          },
          {
            name: 'Kar Chale Ham Fida (कर चले हम फ़िदा)',
            subtopics: [
              'Sainikon ka balidan aur deshprem',
              'Sainikon ka deshvasiyon se aahvan',
              'Desh ki maryada ki raksha',
              'Geet shaili, pratik aur bhasha',
            ],
          },
          {
            name: 'Aatmtran (आत्मत्राण)',
            subtopics: [
              'Ishwar se sahas aur shakti ki prarthna',
              'Vipda mein na darne ki kamna',
              'Swavalamban: sahay nahin, saamarthya',
              'Dukh mein bhi Ishwar par aastha',
              'Prarthna geet ki shaili aur bhasha',
            ],
          },
          {
            name: 'Bade Bhai Sahab (बड़े भाई साहब)',
            subtopics: [
              'Bade bhai sahab ka charitra',
              'Chhote bhai ka khel prem aur safalta',
              'Ratant shiksha pranali par vyangya',
              'Anubhav ki mahatta banam kitabi gyan',
              'Patang prasang aur bade bhai ka sneh',
              'Bhasha shaili aur hasya-vyangya',
            ],
          },
          {
            name: 'Diary ka Ek Panna (डायरी का एक पन्ना)',
            subtopics: [
              '26 January 1931 ka Kolkata',
              'Kolkata vasiyon ka utsah aur taiyari',
              'Subhash Bose ka julus aur police ka daman',
              'Striyon ki bhagidari',
              'Diary vidha aur bhasha',
            ],
          },
          {
            name: 'Tatara-Vamiro Katha (तताँरा-वामीरो कथा)',
            subtopics: [
              'Nicobar ki lokkatha aur parivesh',
              'Tatara aur Vamiro ka prem',
              'Gaanv ki rudhi aur vivah ka niyam',
              'Talwar se dweep ke do tukde',
              'Balidan se rudhiyon ka ant',
              'Lokkatha shaili aur bhasha',
            ],
          },
          {
            name: 'Teesri Kasam ke Shilpkar Shailendra (तीसरी कसम के शिल्पकार शैलेंद्र)',
            subtopics: [
              'Shailendra ka kavi aur geetkar vyaktitva',
              'Teesri Kasam film ka nirman aur Raj Kapoor',
              'Renu ki kahani ka safal filmankan',
              'Vyavsayik asafalta aur Shailendra ki samvedna',
              'Geeton mein saralta aur karuna',
              'Sansmaranatmak shaili aur bhasha',
            ],
          },
          {
            name: 'Ab Kahan Doosre ke Dukh se Dukhi Hone Wale',
            subtopics: [
              'Dharti par sabhi jeevon ka adhikar',
              'Sulaiman aur Nooh ke prasang',
              'Badhti aabadi aur prakriti ka shoshan',
              'Lekhak ki maa ki samvedna',
              'Prakritik asantulan ke parinaam',
              'Bhasha shaili',
            ],
          },
          {
            name: 'Patjhar mein Tooti Pattiyan (पतझर में टूटी पत्तियाँ)',
            subtopics: [
              'Ginni ka sona: shuddh aadarsh aur vyavaharikta (गिन्नी का सोना)',
              'Gandhiji ka vyavaharik aadarshvad',
              'Jhen ki den: tanav bhari jeevan shaili (झेन की देन)',
              'Cha-no-yu: vartaman mein jeena',
              'Prasang shaili aur bhasha',
            ],
          },
          {
            name: 'Kartoos (कारतूस)',
            subtopics: [
              'Wazir Ali ka charitra aur saahas',
              'Wazir Ali ka angrezon se sangharsh',
              'Colonel aur Lieutenant ka samvad',
              'Kartoos maangne ka natakiya prasang',
              'Ekanki ki samvad yojana aur shilp',
            ],
          },
        ],
      },
      {
        name: 'Course B - Sanchayan Part 2 (संचयन भाग २)',
        chapters: [
          {
            name: 'Harihar Kaka (हरिहर काका)',
            subtopics: [
              'Harihar Kaka ka akelapan aur parivar',
              'Bhaiyon ka swarth aur dikhave ka prem',
              'Mahant ka laalach aur dharm ka dhong',
              'Zameen ke liye sangharsh aur hinsa',
              'Kaka ki jagrukta aur nishchay',
              'Rishton par swarth ka prabhav',
            ],
          },
          {
            name: 'Sapnon ke se Din (सपनों के-से दिन)',
            subtopics: [
              'Bachpan ke khel aur saathi',
              'School ka dar aur PT master ki sakhti',
              'Headmaster Sharma ji ka sneh',
              'Scout parade ka utsah',
              'Shiksha mein shaaririk dand par prashn',
              'Aatmakathyatmak shaili aur bhasha',
            ],
          },
          {
            name: 'Topi Shukla (टोपी शुक्ला)',
            subtopics: [
              'Topi aur Iffan ki mitrata',
              'Iffan ki daadi aur Topi ka lagaav',
              'Ghar mein Topi ka akelapan',
              'Dharm se upar insaniyat aur prem',
              'Topi ka do baar fail hona',
              'Bhasha shaili aur vyangya',
            ],
          },
        ],
      },
      {
        name: 'Course B - Writing (रचनात्मक लेखन)',
        chapters: [
          {
            name: 'Anuchchhed Lekhan (अनुच्छेद लेखन)',
            subtopics: [
              'Sanket binduon ka vistar',
              'Poornata aur kramabaddhata',
              'Vishay-kendrit lekhan',
              'Samasikta aur shabd seema',
            ],
          },
          {
            name: 'Aupcharik Patra Lekhan (औपचारिक पत्र लेखन)',
            subtopics: [
              'Aupcharik patra ka praroop',
              'Prarthna aur avedan patra',
              'Shikayat aur sujhav patra',
              'Sanbodhan, vishay aur samapan',
              'Spasht, sankshipt aur sateek bhasha',
            ],
          },
          {
            name: 'Soochna Lekhan (सूचना लेखन)',
            subtopics: [
              'Soochna ka praroop',
              'Saral evam bodhgamya bhasha',
              'Vishay ki spashtata',
              'Sampurn jankari aur aupcharik shishtachar',
            ],
          },
          {
            name: 'Vigyapan Lekhan (विज्ञापन लेखन)',
            subtopics: [
              'Vigyapit vastu ke vishisht gun',
              'Aakarshak lekhan shaili',
              'Prastuti mein nayapan',
              'Nare (slogan) ka upyog',
            ],
          },
          {
            name: 'Email Lekhan (ई-मेल लेखन)',
            subtopics: [
              'Aupcharik email ka praroop',
              'Vishay se sambaddhta',
              'Sankshipt kalevar, sampurn jankari',
              'Karyalayi shishtachar aur aupcharikta',
            ],
          },
          {
            name: 'Laghukatha Lekhan (लघुकथा लेखन)',
            subtopics: [
              'Kathatmakta aur nirantarta',
              'Prabhavi aur patranukool samvad',
              'Rachnatmakta aur kalpanashakti',
              'Jigyasa aur rochakta',
              'Uddeshya kendriyata',
            ],
          },
        ],
      },
    ],
  },
];
