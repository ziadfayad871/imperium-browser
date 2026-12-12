/* Arabic for the whole interface, in one place.
   Three jobs, done on whatever the screen renders:
   1. an English sentence or label that is in the dictionary becomes its Arabic sentence;
   2. a number-plus-unit phrase is rebuilt in Arabic (51 provinces -> 51 ولاية);
   3. every Latin run inside an Arabic sentence is isolated left-to-right, so a full stop never jumps to the
      front of the line and a number never reverses.
   Nation and province names are registered from the map itself, so the 4,571 names in the data are used. */
(function (global) {
  'use strict';

  var WORDS = {
    // ---- the numbers panel
    'What do these numbers mean': 'الأرقام دي معناها إيه',
    'What do these numbers mean?': 'الأرقام دي معناها إيه؟',
    'Your money in the treasury. It grows from taxes paid by the provinces you hold and shrinks with army upkeep.':
      'فلوسك في الخزانة. بتزيد من الضرايب اللي بتدفعها الولايات اللي تحت إيدك، وبتقل من نفقات الجيش.',
    'The men you can recruit. It grows every month from the people of your provinces, and every new army draws on it.':
      'الرجالة اللي تقدر تجندها. بتزيد كل شهر من سكان ولاياتك، وكل جيش جديد بيسحب منها.',
    'The provinces you really hold, not the ones you claim.': 'الولايات اللي فعلًا تحت إيدك، مش اللي بتدّعيها.',
    'How calm the country is, out of 100. When it falls, unrest rises and provinces can slip out of your hands.':
      'مدى هدوء البلد من 100. لما تقل، الاضطرابات بتزيد وولايات ممكن تفلت من إيدك.',
    'War weariness. It rises while you fight, makes your enemy stronger, and falls when you leave the war.':
      'تعب البلد من الحرب. بيزيد وانت بتحارب، وبيقوّي عدوك، وبيقل لما تسيب الحرب.',
    'The small number': 'الرقم الصغير',
    'The change per month of game time': 'التغيير في الشهر',
    'Relations': 'العلاقات', 'Ours': 'عندنا',
    'Save': 'حفظ', 'Campaign saved': 'الحملة اتحفظت',
    'Effect': 'التأثير', 'Field': 'المجال', 'Needs': 'محتاج', 'State': 'الحالة',
    'All': 'الكل', 'Technology tree': 'شجرة التقنيات', 'Nodes': 'العقد', 'List': 'قائمة',
    'Pick a technology': 'اختار تقنية', 'Selected': 'المختار', 'Science': 'العلوم',
    'Available': 'متاحة', 'Locked': 'مقفولة', 'Researched': 'خلصت', 'Researching': 'بتتنفذ',
    'Start research': 'ابدأ البحث', 'Points': 'النقاط',
    'Treasury': 'الخزانة', 'Soldiers': 'الجنود', 'Provinces': 'الولايات', 'Stability': 'الاستقرار',
    'Exhaustion': 'الإجهاد', 'Manpower': 'القوى البشرية', 'Food': 'الغذاء', 'Goods': 'السلع',
    'Water': 'المية', 'Weapons': 'الأسلحة', 'War': 'الحرب', 'Money': 'الفلوس',
    // ---- panels and tabs
    'Economy': 'الاقتصاد', 'Economy & Finance': 'الاقتصاد والمالية', 'Budget': 'الميزانية',
    'Military': 'الجيش', 'Armed Forces': 'القوات المسلحة', 'Diplomacy': 'الدبلوماسية',
    'Alliances': 'التحالفات', 'Organisations': 'المنظمات', 'Invite cost': 'تكلفة الدعوة', 'Invite': 'دعوة',
    'Cities': 'المدن', 'Bloc': 'الكتلة', 'Search province': 'ابحث عن ولاية', 'members': 'أعضاء',
    'Diplomacy & Alliances': 'الدبلوماسية والتحالفات', 'Queue': 'قائمة الانتظار',
    'Nothing under construction.': 'مفيش حاجة بتتبني', 'Overview': 'نظرة عامة',
    'Local Administration': 'إدارة محلية', 'Province': 'الولاية',
    'No project': 'مفيش مشروع', 'Units in province': 'الوحدات في الولاية', 'No army here.': 'مفيش جيش هنا',
    'suspended': 'موقوف', 'sanctioned': 'معاقب',
    'Active': 'شغال', 'Completed': 'خلص',
    'gold': 'ذهب', 'months': 'شهر', 'Era': 'الحقبة', 'Build all': 'ابني الكل', 'Other': 'أخرى',
    'Civilian': 'مدني', 'Civic': 'خدمات', 'Military': 'عسكري', 'Infrastructure': 'بنية تحتية',
    'Economy': 'اقتصاد', 'Technology': 'التقنية',
    'the line above is prices, the dashed one is the target': 'الخط الذهبي هو الأسعار، والمتقطع هو الهدف',
    'Prices, last twelve months': 'الأسعار في آخر 12 شهر', 'Prices, last': 'الأسعار في آخر', 'months': 'شهور', 'Target': 'الهدف',
    'Central bank': 'البنك المركزي', 'Interest rate': 'سعر الفايدة', 'Inflation': 'التضخم',
    'Income kept': 'الدخل اللي بيفضل', 'Heading to': 'رايح على', 'The bank': 'البنك', 'Rate': 'الفايدة',
    'A higher rate pulls prices down and slows the country; a lower one lets prices run and eats what the treasury collects.':
      'فايدة أعلى بتنزّل الأسعار وبتّهدي البلد، وفايدة أقل بتسيب الأسعار تجري وبتاكل من اللي الخزانة بتحصّله',
    'Could not read the bank.': 'مش قادر أقرا البنك',
    'Industry and armament': 'الصناعة والتسليح المحلي', 'Infrastructure': 'البنية التحتية', 'Decisions': 'كروت القرارات', 'What the people remember': 'ذاكرة الشعوب', 'Under occupation': 'تحت الاحتلال', 'No province is under occupation right now': 'مفيش محافظة محتلة دلوقتي',
    'unrest from memory': 'غضب من الذاكرة', 'the floor': 'الأرضية', 'anger': 'غضب',
    'A province remembers an occupation for': 'المحافظة بتفتكر الاحتلال',
    'War and peace': 'الحرب والسلام',
    'Goal': 'الهدف',
    'Your score': 'نقاطك',
    'Their score': 'نقاطهم',
    'Their exhaustion': 'إجهادهم',
    'They will sign': 'هيوافقوا',
    'They will refuse': 'هيرفضوا',
    'Offer': 'اطلب',
    'needs': 'محتاج',
    'points': 'نقطة',
    'The war': 'الحرب',
    'Terms': 'الشروط',
    'Claims': 'المطالبات',
    'resistance': 'المقاومة',
    'The ground you hold': 'الأرض اللي ماسكها',
    'Allies and blockade': 'التحالفات والحصار',
    'National focus': 'شجرة التركيز الوطنية',
    'Working on': 'شغال على',
    'Nothing is running. Pick a focus.': 'مفيش تركيز شغال. اختار واحد.',
    'done': 'خلص',
    'available': 'متاح',
    'locked': 'مقفول',
    'Start': 'ابدأ',
    'months': 'شهور',
    'Could not read the focus tree.': 'مش قادر أقرا شجرة التركيز.',
    'Your allies': 'حلفاؤك',
    'Army': 'الجيش',
    'Treasury': 'الخزانة',
    'Allies': 'الحلفاء',
    'Last between us': 'آخر موقف:',
    'Nothing has happened between us yet.': 'مفيش حاجة حصلت بينكم لسه.',
    'strength': 'قوة',
    'leaving': 'خطر الخيانة',
    'Support': 'ادعمهم',
    'with you against': 'معاك ضد',
    'not in your war': 'مش في حربك',
    'their exhaustion': 'إجهادهم',
    'You are in no alliance right now.': 'إنت مش في أي حلف دلوقتي.',
    'The blockade': 'الحصار',
    'Your fleets': 'أساطيلك',
    'on blockade': 'على الحصار',
    'cut': 'قطع',
    'their escorts': 'حمايتهم',
    'your fleets on their coast': 'أساطيلك على سواحلهم',
    'coastal provinces': 'محافظة ساحلية',
    'You are at war with nobody, so there is no coast to close.': 'إنت مش في حرب مع حد، فمفيش ساحل تقفله.',
    'You have no fleet. First step: build one from the navy screen.': 'مفيش أسطول عندك. أول خطوة: ابني أسطول من شاشة البحرية.',
    'Could not read the alliances.': 'مش قادر أقرا التحالفات.',
    'None of their ground is in your hands.': 'مفيش أرض منهم في إيدك.',
    'an army is holding it': 'فيه جيش ماسكها',
    'needs an army in it': 'محتاجة جيش فيها',
    'Claimed': 'اللي طالب بيه',
    'You claim': 'إنت طالب بـ',
    'No claim on their land yet.': 'لسه مفيش مطالبة على أرضهم.',
    'Could not read the wars.': 'مش قادر أقرا حالة الحروب.',
    'You are not at war with anyone right now.': 'إنت مش في حرب مع حد دلوقتي.',
    'A war starts from a country card, and its goal is chosen there.': 'الحرب بتبدأ من كارت الدولة، والهدف بيتحدد من هناك.',
    'months and will not settle below the floor in that time': 'شهر ومبتنزلش تحت الأرضية في الفترة دي',
    'Nothing recent is remembered in your provinces.': 'مفيش حاجة حديثة متفتكرة في محافظاتك.',
    'Who the people are angry at': 'الناس زعلانة من', 'Nobody has wronged you yet.': 'محدش ظلمك لسه.',
    'The memory': 'الذاكرة', 'Anger': 'الزعل', 'Could not read the memory.': 'مش قادر أقرا الذاكرة.', 'On the desk': 'على المكتب',
    'The question': 'السؤال', 'Choose': 'اختار', 'stability': 'استقرار', 'unrest': 'غضب',
    'literacy': 'قراءة', 'treasury': 'الخزنة', 'the desk waits': 'المكتب مستني',
    'No card is waiting. One lands every few months.': 'مفيش كارت مستني. واحد بييجي كل كام شهر.',
    'The desk': 'المكتب', 'Waiting': 'مستني', 'Could not read the desk.': 'مش قادر أقرا المكتب.', 'Nothing is built yet: no finished road, railway, port or fort.': 'لسه مفيش حاجة مبنية: مفيش طريق ولا سكة ولا ميناء ولا حصن خلص.',
    'Build a road here first': 'ابني طريق هنا الأول', 'Weakest': 'الأضعف',
    'against a country average of': 'ومتوسط البلد', 'a road here is worth more than anywhere else': 'طريق هنا بيفرق أكتر من أي مكان تاني', 'its supply is': 'إمدادها', 'Roads': 'طرق',
    'Railways': 'سكك', 'Forts': 'حصون', 'March speed': 'سرعة الزحف', 'Supply': 'الإمداد',
    'The weakest supply': 'أضعف الإمداد', 'A road costs': 'الطريق بـ', 'and a railway': 'والسكة بـ',
    'from the build list': 'من قايمة البناء', 'the army marches faster through both': 'الجيش بيزحف أسرع في الاتنين',
    'Could not read the roads.': 'مش قادر أقرا الطرق.', 'Arms plant': 'مصنع سلاح',
    'Without coal and iron the line makes': 'من غير فحم وحديد الخط بيطلع', 'of its weapons and': 'من أسلحته و',
    'of its goods': 'من بضاعته', 'Civilian factories': 'مصانع مدنية', 'Arms plants': 'مصانع سلاح',
    'steel': 'حديد وصلب', 'Goods a month': 'بضاعة في الشهر', 'Weapons a month': 'سلاح في الشهر', 'the armies need': 'الجيش محتاج',
    'Weapons in store': 'سلاح في المخزن', 'Turn the civilian factory in': 'حوّل المصنع المدني في',
    'into an arms plant': 'لمصنع سلاح', 'months': 'شهور', 'Convert': 'حوّل',
    'No finished civilian factory to convert yet.': 'مفيش مصنع مدني خلص عشان تحوّله.',
    'The factories': 'المصانع', 'Output': 'الإنتاج', 'Could not read the factories.': 'مش قادر أقرا المصانع.',
    'Characters': 'الشخصيات', 'skill': 'مهارة', 'loyalty': 'ولاء', 'competence': 'كفاءة', 'may sell out': 'ممكن يبيع',
    'may defect': 'ممكن يهرب', 'men': 'جندي', 'At risk': 'على الحافة', 'a gift': 'الهدية',
    'buys': 'بتجيب', 'Generals': 'القادة', 'Below': 'تحت',
    'a man starts listening to offers.': 'الراجل بيبدأ يسمع العروض.', 'The government': 'الحكومة',
    'Loyalty': 'الولاء', 'Could not read the characters.': 'مش قادر أقرا الشخصيات.',
    'Education and health': 'التعليم والصحة', 'Schools': 'المدارس', 'Hospitals': 'المستشفيات',
    'reads': 'بيقرا', 'health': 'صحة', 'Reads and writes': 'بيعرفوا يقرا ويكتب',
    'costs a month': 'تكلفتها في الشهر', 'Where the most people live': 'أكبر المحافظات سكانًا', 'The weakest provinces': 'أضعف المحافظات', 'Literacy': 'معرفة القراءة',
    'they gain every month; below it they lose ground.': 'بيكسبوا كل شهر، وتحتها بيخسروا.',
    'Could not read the schools.': 'مش قادر أقرا بيانات التعليم.', 'No province to show.': 'مفيش محافظة تتعرض.',
    'World editor': 'محرر العالم', 'nothing is being built': 'مفيش بناء شغال دلوقتي', 'Makes a month': 'بيعمل في الشهر', 'water': 'مية', 'food': 'أكل', 'goods': 'بضاعة', 'Next to it': 'اللي جنبه', 'Owner': 'صاحبها', 'Population': 'سكان', 'Wealth': 'ثروة',
    'People +10%': 'سكان +10%', 'People -10%': 'سكان -10%', 'Wealth +10': 'ثروة +10',
    'Take the province': 'ضم المحافظة', 'The province': 'المحافظة', 'Value': 'القيمة',
    'Pick a province on the map first.': 'اختار محافظة على الخريطة الأول.',
    'Ports and customs': 'الموانئ والجمارك', 'The tariff': 'الجمارك', 'The tariff now': 'الجمارك دلوقتي', 'Rate': 'النسبة',
    'Ports': 'الموانئ', 'Customs a month': 'الجمارك في الشهر', 'unrest': 'غضب',
    'Above': 'فوق', 'the smugglers take over and the port provinces lose order.': 'التهريب بيزيد ومحافظات الموانئ بتفقد النظام.',
    'Below': 'تحت', 'the ports stay quiet.': 'الموانئ بتفضل هادية.',
    'Could not read the customs.': 'مش قادر أقرا الجمارك.',
    'No port yet. A port is in the build list.': 'مفيش ميناء لسه. الميناء موجود في قايمة البناء.',
    'Water and dams': 'المية والسدود', 'Water': 'مية', 'The thirstiest provinces': 'أعطش المحافظات',
    'The country makes': 'البلد بتطلع', 'of the': 'من', 'it drinks': 'اللي بتشربه',
    'Dams': 'السدود', 'done': 'خلص', 'building': 'بيتبني', 'a dam waters its own province': 'السد بيزوّد مية محافظته',
    'and takes from the next one': 'وبينقص من اللي جنبه',
    'No dams yet. A dam is in the build list.': 'مفيش سدود لسه. السد موجود في قايمة البناء.',
    'Could not read the water.': 'مش قادر أقرا المية.',
    'No province is short of water.': 'مفيش محافظة ناقصها مية.',
    'Natural resources': 'الموارد الطبيعية', 'What the country digs up': 'اللي البلد بتطلعه من الأرض',
    'Output': 'إنتاج', 'Need': 'احتياج', 'of': 'من', 'enough': 'كفاية', 'short': 'نقص',
    'A province carries its share of the country figure, by population.': 'كل محافظة واخدة نصيبها من رقم البلد على قد سكانها.', 'Weapons from the factories': 'الأسلحة من المصانع',
    'Goods from the factories': 'البضاعة من المصانع', 'Worst gap': 'أكبر نقص',
    'Could not read the resources.': 'مش قادر أقرا الموارد.',
    'Nothing is coming out of the ground.': 'مفيش حاجة بتطلع من الأرض.',
    'rioting': 'بيتظاهروا', 'Oil': 'بترول', 'Coal': 'فحم', 'Iron': 'حديد', 'Rubber': 'مطاط',
    'Press': 'الصحافة', 'On the front page': 'على الصفحة الأولى', 'Stories': 'الأخبار',
    'The government': 'الحكومة', 'Answers': 'الردود', 'Muzzles': 'مرات كتم الصحافة',
    'Address the country': 'كلّم البلد', 'Muzzle the papers': 'اكمم الصحافة',
    'costs a stability a month': 'بتاخد نقطة استقرار كل شهر',
    'Nothing is running. The street is quiet.': 'مفيش حاجة شغالة. الشارع هادي',
    'Could not read the press.': 'مش قادر أقرا الصحافة', 'Reputation': 'السمعة',
    'Government': 'الحكومة', 'Politics': 'السياسة', 'Statistics': 'الإحصاءات', 'Society': 'المجتمع',
    'Leaders & Ministers': 'القادة والوزراء', 'World & Maps': 'العالم والخرايط', 'World': 'العالم',
    'Research': 'البحث', 'Navy': 'البحرية', 'Air Force': 'القوات الجوية', 'Intelligence': 'المخابرات',
    'Construction': 'البناء', 'Command': 'القيادة', 'Settings': 'الإعدادات', 'Empire': 'الإمبراطورية',
    'Army': 'الجيش', 'Air': 'الجوية', 'More': 'المزيد', 'Alliance': 'التحالف', 'Science': 'العلم',
    'Industry': 'الصناعة', 'Units': 'الوحدات', 'Generals': 'القادة', 'Operations': 'العمليات',
    'News': 'الأخبار', 'Cabinet': 'الوزارة', 'Parliament': 'البرلمان', 'Ground Forces': 'القوات البرية',
    'Air Forces': 'القوات الجوية', 'Naval Forces': 'القوات البحرية', 'Air Defense': 'الدفاع الجوي',
    'Military Bases': 'القواعد العسكرية', 'Divisions': 'الفرق', 'Composition': 'التشكيل',
    'Domains': 'المجالات', 'Infantry': 'مشاة', 'Armour': 'مدرعات', 'Naval': 'بحري',
    'All units': 'كل الوحدات', 'Unit': 'الوحدة', 'Type': 'النوع', 'Where': 'المكان', 'State': 'الحالة',
    'Ready': 'جاهز', 'Selected unit': 'الوحدة المختارة', 'Location': 'الموقع', 'Status': 'الحالة',
    'Range / speed / armour': 'المدى / السرعة / التدريع', 'Formations': 'التشكيلات',
    'More details': 'تفاصيل أكتر', 'Disband': 'تسريح', 'Commanders': 'القادة', 'Unassigned': 'غير معيّن',
    'Assign': 'تعيين', 'Loyalty': 'الولاء', 'Reserves': 'الاحتياطي', 'Training': 'التدريب',
    'Now': 'دلوقتي', 'Equipment': 'التجهيز', 'Procurement': 'المشتريات', 'Deals': 'الصفقات',
    'Weapons in store': 'أسلحة في المخزن', 'Open deals': 'صفقات مفتوحة', 'Development': 'التطوير',
    'Modernization': 'التحديث', 'Research points': 'نقاط البحث', 'Technologies done': 'تقنيات مكتملة',
    'View tech tree': 'شوف شجرة التقنيات', 'Strategic arsenal': 'الترسانة الاستراتيجية',
    'Missiles': 'الصواريخ', 'Short-range missiles': 'صواريخ قصيرة المدى',
    'Long-range missiles': 'صواريخ بعيدة المدى', 'Nuclear capabilities': 'القدرات النووية',
    'Manage': 'إدارة', 'The state': 'الدولة', 'War exhaustion': 'إجهاد الحرب', 'Seats': 'المقاعد',
    'Unity': 'الوحدة', 'Reform': 'الإصلاح', 'Order': 'النظام', 'Next election': 'الانتخابات الجاية',
    'Form of government': 'شكل الحكم', 'The street': 'الشارع', 'Recent': 'الأحدث',
    'Restless provinces': 'ولايات مضطربة', 'Police': 'الشرطة', 'Nation': 'الدولة', 'Anger': 'الغضب',
    'Relation': 'العلاقة', 'Offer white peace': 'اعرض سلام أبيض',
    'Offer peace with tribute': 'اعرض سلام بجزية', 'Accept the alliance': 'اقبل التحالف',
    'Break the treaty': 'فسخ المعاهدة', 'Pay tribute': 'ادفع جزية', 'Fund the rebels': 'موّل الثوار',
    'Make it a subject': 'خليه تابع ليك', 'Neutral': 'محايد', 'Not at war': 'مش في حرب',
    'It puts someone on your side': 'بيخلي حد في صفك', 'No treaty': 'مفيش معاهدة',
    '100 from the treasury': '100 من الخزانة', '50 from the treasury': '50 من الخزانة',
    '60 from the treasury, and it fights with you': '60 من الخزانة، وبيحارب معاك',
    'Win a war against it, or be twice its size': 'اكسب حرب ضده، أو خليك ضعف حجمه',
    'Points': 'النقاط', 'Done': 'خلص', 'Running': 'جاري', 'Technology tree': 'شجرة التقنيات',
    'Nodes': 'العقد', 'List': 'قائمة', 'Selected': 'المختار', 'Effect': 'التأثير', 'Field': 'المجال',
    'Needs': 'محتاج', 'nothing': 'ولا حاجة', 'available': 'متاح', 'Start research': 'ابدأ البحث',
    'Build': 'بناء', 'Details': 'التفاصيل', 'Close': 'إغلاق', 'All': 'الكل', 'Cancel': 'إلغاء',
    'thousand men': 'ألف جندي', 'Strength': 'الحجم', 'Cost': 'التكلفة', 'Men drawn': 'جنود من القوى البشرية',
    'Time': 'الوقت', 'Enters service this turn': 'يدخل الخدمة في نفس الدور', 'Commander': 'القائد',
    'No commander': 'بدون قائد', 'Skill': 'المهارة', 'Loyalty': 'الولاء', 'Confirm': 'تأكيد',
    'Not enough in the treasury.': 'الخزانة مش كفاية.', 'Not enough manpower.': 'القوى البشرية مش كفاية.',
    'Every commander already leads an army.': 'كل القادة بيقودوا جيوش بالفعل.',
    'Pick one of your provinces on the map first.': 'اختار ولاية من ولاياتك على الخريطة الأول.',
    'Menu': 'القائمة', 'International Organizations': 'المنظمات الدولية', 'Debt': 'الديون',
    'While you were away': 'وانت بعيد', 'Why did they attack me?': 'ليه هجم عليّ؟', 'Campaign book': 'سجل الحملة',
    'Campaign score': 'نتيجة الحملة', 'Save campaign': 'حفظ الحملة', 'Taxes': 'الضرايب',
    'Auto-build': 'بناء تلقائي', 'Console (cheats)': 'الكونسول (غش)', 'Console': 'الكونسول',
    'Auto-recruit': 'تجنيد تلقائي', 'Treasury reserve': 'احتياطي الخزانة', 'On': 'مفتوح', 'Off': 'مقفول',
    'Population': 'السكان', 'Owner': 'صاحب الولاية', 'Building': 'المبنى', 'Nothing': 'مفيش',
    'Decision': 'القرار', 'Score': 'النقاط', 'Weights': 'الأوزان', 'Aggression': 'العدوانية',
    'Caution': 'الحذر', 'Trade': 'التجارة', 'Revenge': 'الانتقام', 'Factors': 'العوامل',
    'Alternatives': 'البدائل', 'What would have changed it': 'اللي كان ممكن يغيّر القرار',
    'Away report': 'تقرير الغياب', 'From': 'من', 'To': 'إلى', 'Wars': 'الحروب',
    'Provinces taken': 'ولايات اتاخدت', 'Battles': 'معارك', 'Treaties broken': 'معاهدات اتنقضت',
    'What happened': 'اللي حصل', 'Nothing major happened while you were away.': 'مفيش حاجة كبيرة حصلت وانت بعيد.',
    'Wars declared': 'حروب اتعلنت', 'Nothing worth recording happened in this period.': 'مفيش حاجة تستاهل تتسجل في الفترة دي.',
    'No turning point yet.': 'مفيش نقطة تحول لسه.', 'You owe': 'انت مدين', 'Owed to you': 'مستحق لك',
    'Rate offered to you': 'الفايدة المعروضة لك', 'You can lend to': 'تقدر تقرض',
    'Fund condition: taxes 45% or more, and no war.': 'شرط الصندوق: الضرايب 45% أو أكتر، ومفيش حرب.',
    'Income multiplier from memberships': 'مضاعف الدخل من العضويات', 'Member': 'عضو', 'Not a member': 'مش عضو',
    'United Nations': 'الأمم المتحدة', 'International Monetary Fund': 'صندوق النقد الدولي',
    'World Bank': 'البنك الدولي', 'European Union': 'الاتحاد الأوروبي',
    'Start with the console enabled': 'ابدأ بالكونسول مفتوح',
    'This world started without cheats, so the console is locked. Start a new world and enable it there.':
      'العالم ده بدأ من غير غش، فالكونسول مقفول. ابدأ عالم جديد وفعّله من هناك.',
    'Why did it attack me': 'ليه هجم عليّ؟', 'attack': 'هجوم', 'Military superiority': 'التفوق العسكري',
    'No allies for the enemy': 'مفيش حلفاء للعدو', 'Border pressure': 'ضغط الحدود',
    'Province wealth': 'ثروة الولايات', 'Supply risk': 'خطر الإمداد',
    'OPEC': 'أوبك', 'NATO': 'الناتو', 'World Trade Organization': 'منظمة التجارة العالمية',
    'Arab League': 'جامعة الدول العربية', 'African Union': 'الاتحاد الأفريقي', 'ASEAN': 'آسيان',
    'BRICS': 'بريكس', 'G20': 'مجموعة العشرين', 'G7': 'مجموعة السبع', 'SCO': 'منظمة شنغهاي',
    'Confirm': 'تأكيد', 'Type the number you want and press Confirm. The change is written to the log.':
      'اكتب الرقم اللي عايزه واضغط تأكيد. التغيير بيتكتب في السجل.',
    'This world started without cheats, so the console is locked. Start a new world and enable «Start with the console enabled».':
      'العالم ده بدأ من غير غش، فالكونسول مقفول. ابدأ عالم جديد وفعّل «ابدأ بالكونسول مفتوح».',
    'Campaign book:': 'سجل الحملة:', 'No direct benefit': 'مفيش فايدة مباشرة',
    'Coalition risk': 'خطر التحالفات', 'recruit an army': 'جنّد جيش', 'wait': 'استنى',
    'raise taxes': 'ارفع الضرايب',
    'build fortifications in': 'بني تحصينات في',
    '/mo': 'شهريًا', '/month': 'شهريًا',
    'Cheats': 'الغش', 'Turn cheats on': 'شغّل الغش', 'Open the menu': 'افتح القائمة',
    'Cheats are off, so the console is locked. Turn cheats on from here or from the menu.':
      'الغش مقفول، فالكونسول مقفول. شغّل الغش من هنا أو من القائمة.',
    'Cheats on. The console is open.': 'الغش شغال. الكونسول مفتوح.',
    'Cheats off. The console is locked.': 'الغش مقفول. الكونسول مقفول.',
    'Enter the number first': 'اكتب الرقم الأول',
    'Lay down a fleet here': 'ابني أسطول هنا', 'Form a wing': 'كوّن سرب',
    'This province': 'الولاية دي', 'Form the wing': 'كوّن السرب', 'for': 'مقابل',
    'has no air base of yours. Build an air base there first.': 'مفيش فيها قاعدة جوية ليك. ابني قاعدة جوية هناك الأول.',
    'no runway': 'مفيش ممر طيران', 'Superiority adds': 'التفوق بيضيف',
    'to your armies within': 'لجيوشك في نطاق', 'provinces; interdiction takes': 'ولاية؛ الاعتراض بيخصم',
    'supply off enemy ground in the same reach.': 'إمداد من أرض العدو في نفس النطاق.',
    'planes': 'طائرة', 'ships': 'سفينة',
 'Move': 'تحريك', 'Select provinces': 'تحديد ولايات',
    'Clear selection': 'إلغاء التحديد', 'Hide this rail': 'اقفل الشريط',
    'Show the rail': 'افتح الشريط', 'Tap a destination on the map': 'اضغط على الوجهة على الخريطة',
    'Can join': 'ممكن ينضم', 'Members': 'الأعضاء', 'Current': 'الحالي', 'Change': 'تغيير',
    'Ministers': 'الوزراء', 'Finance': 'المالية', 'Defence': 'الدفاع', 'Interior': 'الداخلية',
    'Foreign Affairs': 'الخارجية', 'Nuclear program': 'البرنامج النووي', 'Fund': 'موّل',
    'Step': 'خطوة', 'Not at war': 'مش في حرب', 'Unrest': 'الاضطرابات', 'Skill': 'المهارة',
    'Battles': 'المعارك', 'Power': 'القوة', 'Level': 'المستوى', 'Turn': 'دور',
    'No operation under way.': 'مفيش عملية جارية.', 'Nothing on the street.': 'الشارع هادي.',
    'This government holds no elections': 'الحكومة دي مش بتعمل انتخابات',
    'Taxes unchanged': 'الضرايب زي ما هي', 'stability steady': 'الاستقرار ثابت',
    'Provinces of another faith grow restless': 'ولايات من دين تاني بتضطرب',
    'Taxes rise with the minister\'s competence': 'الضرايب بتزيد بكفاءة الوزير',
    'Recruitment grows with the minister\'s competence': 'التجنيد بيزيد بكفاءة الوزير',
    'Stability holds when the minister is competent': 'الاستقرار بيثبت لما الوزير كفء',
    'Anger falls faster with a competent minister': 'الغضب بيقل أسرع مع وزير كفء',
    'Replacing a minister costs 40': 'تغيير الوزير بيكلف 40',
    'Changing it costs 120': 'تغييرها بيكلف 120',
    'One warhead wipes the province\'s buildings and halves its population':
      'رأس نووي بيمسح مباني الولاية ونص سكانها',
    'Civilian factories': 'مصانع مدنية',
    'needs 3 provinces with a civilian factory, you have': 'محتاج 3 ولايات فيها مصنع مدني، عندك',
    'If someone attacks a member, the rest of the alliance joins the war':
      'لو حد هجم على عضو، باقي التحالف بيدخل الحرب',
    'and you cannot declare war on your own member': 'ومش تقدر تعلن حرب على عضو معاك',
    'and others': 'وغيرهم', 'governing': 'الحزب الحاكم', 'Labour': 'العمال',
    'The change per month of game time: + means it is rising,': 'التغيير في الشهر: + معناه بيزيد،',
    'means it is falling.': 'معناه بيقل.', 'of': 'من',
    // ---- tooltips
    'Play or pause|Starts and stops the simulation clock': 'تشغيل أو إيقاف|بيشغّل ويوقف ساعة المحاكاة',
    'Game speed|How fast the clock runs': 'سرعة اللعبة|مدى سرعة الساعة',
    'Alliance|Your bloc, its members and its power': 'التحالف|كتلتك وأعضاؤها وقوتها',
    'Build|Construction for the selected province': 'بناء|الإنشاء في الولاية المختارة',
    'What do these numbers mean|One line for every figure in the bar': 'الأرقام دي معناها إيه|سطر لكل رقم في الشريط',
    'Close|Close this screen': 'إغلاق|اقفل الشاشة دي',
    'Command|The month, the ledger and the next turn': 'القيادة|الشهر والحساب والدور الجاي',
    'Diplomacy|Who is angry, who is allied, what can be offered': 'الدبلوماسية|مين غضبان ومين حليف وإيه اللي يتعرض',
    'Economy|Treasury, budget and tax': 'الاقتصاد|الخزانة والميزانية والضرايب',
    'Military|Armies, morale, supply and equipment': 'الجيش|الجيوش والمعنويات والإمداد والتجهيز',
    'Construction|Provinces and what can be built in them': 'البناء|الولايات وإيه اللي يتبني فيها',
    'Research|Science points and the technology tree': 'البحث|نقاط العلم وشجرة التقنيات',
    'Politics|Government, parliament and the street': 'السياسة|الحكومة والبرلمان والشارع',
    'Society|Statistics, power and the world ranking': 'المجتمع|الإحصاءات والقوة وترتيب العالم',
    'World|Organisations, alliances and the map': 'العالم|المنظمات والتحالفات والخريطة',
    'Settings|Save, load and the campaign options': 'الإعدادات|الحفظ والتحميل وخيارات الحملة',
    'Empire|Treasury and the national ledger': 'الإمبراطورية|الخزانة وحساب الدولة',
    'Army|Units, generals and procurement': 'الجيش|الوحدات والقادة والمشتريات',
    'Navy|Fleets, missions and blockade': 'البحرية|الأساطيل والمهام والحصار',
    'Air Force|Wings, missions and air defence': 'القوات الجوية|الأسراب والمهام والدفاع الجوي',
    'Research|Pick a project and spend points': 'البحث|اختار مشروع واصرف نقاط',
    'Constitution|Government and the cabinet': 'الدستور|الحكومة والوزارة',
    'Diplomacy|Every nation you can reach': 'الدبلوماسية|كل دولة تقدر توصلها',
    'Intelligence|Run a spy mission against a nation': 'المخابرات|نفّذ مهمة تجسس على دولة',
    'More|The full menu of screens': 'المزيد|قائمة كل الشاشات',
    'Select|Select provinces on the map': 'تحديد|حدد ولايات على الخريطة',
    'Move|March this army to a province': 'تحريك|حرّك الجيش لولاية',
    'Details|What this province holds': 'التفاصيل|اللي في الولاية دي',
    'Recruit|Raise a new army here': 'تجنيد|كوّن جيش جديد هنا',
    // ---- the sheets seen on the phone
    'A mission costs 50 from the treasury, runs against the nation you pick, and can be exposed.':
      'المهمة بتكلف 50 من الخزانة، وبتتنفذ ضد الدولة اللي تختارها، وممكن تنكشف.',
    'Spy': 'جاسوس', 'Quiet': 'هادئ',
    'Pick a province with an air base of yours, then form a wing.':
      'اختار ولاية فيها قاعدة جوية بتاعتك، وبعدين شكّل سرب.',
    'Blockade on you': 'حصار عليك', 'Your fleets': 'أسطولك',
    'You have no fleet at sea.': 'مفيش أسطول ليك في البحر.',
    'You have no fleet at sea': 'مفيش أسطول ليك في البحر',
    'Pick a province on the map first, or use Select provinces.':
      'اختار ولاية على الخريطة الأول، أو استخدم تحديد ولايات.',
    'What do these numbers mean?': 'الأرقام دي معناها إيه؟',
    'The change per month of game time: + means it is rising,': 'التغيير في الشهر: + معناه بيزيد،',
    'means it is falling.': 'معناه بيقل.',
    'If someone attacks a member, the rest of the alliance joins the war': 'لو حد هجم على عضو، باقي التحالف بيدخل الحرب',
    'and you cannot declare war on your own member': 'ومش تقدر تعلن حرب على عضو معاك',
    'stability': 'الاستقرار', '1 a month': '+1 شهريًا', 'Taxes': 'الضرايب', 'Monarchy': 'ملكية',
    'NATO': 'الناتو', 'Men': 'الجنود', 'Reserves': 'الاحتياطي', 'Training': 'التدريب',
    'Development': 'التطوير', 'Modernization': 'التحديث', 'Politics': 'السياسة',
    'Intelligence': 'المخابرات', 'Air Force': 'القوات الجوية', 'Armed Forces': 'القوات المسلحة',
    // ---- tooltip bodies
    'Starts and stops the simulation clock': 'بيشغّل ويوقف ساعة المحاكاة',
    'How fast the clock runs': 'مدى سرعة الساعة',
    'Your bloc, its members and its power': 'كتلتك وأعضاؤها وقوتها',
    'Construction for the selected province': 'الإنشاء في الولاية المختارة',
    'One line for every figure in the bar': 'سطر لكل رقم في الشريط',
    'The map gets the space back': 'الخريطة تاخد المساحة',
    'The month, the ledger and the next turn': 'الشهر والحساب والدور الجاي',
    'Who is angry, who is allied, what can be offered': 'مين غضبان ومين حليف وإيه اللي يتعرض',
    'Treasury, budget and tax': 'الخزانة والميزانية والضرايب',
    'Armies, morale, supply and equipment': 'الجيوش والمعنويات والإمداد والتجهيز',
    'Provinces and what can be built in them': 'الولايات وإيه اللي يتبني فيها',
    'Science points and the technology tree': 'نقاط العلم وشجرة التقنيات',
    'Government, parliament and the street': 'الحكومة والبرلمان والشارع',
    'Statistics, power and the world ranking': 'الإحصاءات والقوة وترتيب العالم',
    'Organisations, alliances and the map': 'المنظمات والتحالفات والخريطة',
    'Save, load and the campaign options': 'الحفظ والتحميل وخيارات الحملة',
    'Every screen of the state': 'كل شاشات الدولة',
    'Treasury and the national ledger': 'الخزانة وحساب الدولة',
    'Units, generals and procurement': 'الوحدات والقادة والمشتريات',
    'Fleets, missions and blockade': 'الأساطيل والمهام والحصار',
    'Wings, missions and air defence': 'الأسراب والمهام والدفاع الجوي',
    'short by': 'ناقص',
    'heat': 'سخونة',
    'the country wants': 'البلد محتاج',
    'none': 'مفيش',
    'A fleet sails from a naval base, and you have none yet.': 'الأسطول بيطلع من قاعدة بحرية، ومفيش عندك قاعدة لسه.',
    'You hold': 'عندك',
    'coastal provinces: a port in one of them is the first step, from the build list.': 'ولاية على الساحل — أول خطوة ميناء في واحدة منهم، من قائمة البناء.',
    'You have': 'عندك',
    'naval bases. Pick one of their provinces on the map, then lay a fleet down for': 'قاعدة بحرية. اختار ولاية منهم على الخريطة وابني أسطول بـ',
    'ships': 'سفينة',
    'You have no air base yet. An air base is built from the build list in a province, and the wing comes after it.': 'مفيش عندك قاعدة جوية لسه. القاعدة الجوية بتتبني من قائمة البناء في ولاية، والسرب بييجي بعدها.',
    'air bases. Pick one of their provinces on the map, then form a wing for': 'قاعدة جوية. اختار ولاية منهم على الخريطة وشكّل سرب بـ',
    'aircraft': 'طائرة',
    'You hold no coast at all, so a fleet has nowhere to sail from yet.': 'مفيش عندك ساحل أصلاً، فالأسطول ملوش مكان يطلع منه لسه.',
    'Nothing is being researched and you have': 'مفيش بحث شغال وعندك',
    'points. Pick a technology from the tree and start it.': 'نقطة. اختار تقنية من الشجرة وابدأها.',
    'Nothing is being researched and no points are coming in yet. A laboratory is built from the build list.': 'مفيش بحث شغال ومفيش نقاط بتوصل لسه. المعمل بيتبني من قائمة البناء.',
    'moveHint': 'دوس على الوجهة على الخريطة',
    'tagline': 'احكم العالم · غيّر التاريخ',
    'selected at': 'مختار في',
    'tap a destination': 'دوس على الوجهة',
    'the map': 'الخريطة',
    'Pick a project and spend points': 'اختار مشروع واصرف نقاط',
    'Government and the cabinet': 'الحكومة والوزارة',
    'Every nation you can reach': 'كل دولة تقدر توصلها',
    'Run a spy mission against a nation': 'نفّذ مهمة تجسس على دولة',
    'The full menu of screens': 'قائمة كل الشاشات', 'Constitution': 'الدستور', 'Constitution|Government and the cabinet': 'الدستور|الحكومة والوزارة',
    'Play or pause': 'تشغيل أو إيقاف', 'Game speed': 'سرعة اللعبة', 'Mor': 'معن', 'Sup': 'إمد',
    'Tnk': 'درع', 'k': 'ألف', 'taxes': 'ضرايب', 'Programme': 'البرنامج', 'Factories': 'المصانع',
    'Alliance:': 'التحالف:', 'Government:': 'الحكومة:', 'State religion:': 'دين الدولة:',
    'Monarchy': 'ملكية', 'Republic': 'جمهورية', 'Dictatorship': 'ديكتاتورية', 'Theocracy': 'ثيوقراطية',
    'Christians': 'مسيحيين', 'Muslims': 'مسلمين', 'Taxes +5%': 'الضرايب +5%',
    'Taxes +12%': 'الضرايب +12%', 'stability +1 a month': 'الاستقرار +1 شهريًا',
    'Artillery': 'مدفعية', 'Fighters': 'مقاتلات', 'Radar': 'رادار', 'Assembly Line': 'خط تجميع',
    'Synthetic Fuel': 'وقود صناعي', 'Logistics': 'لوجستيات',
    'Improved Infantry Weapons': 'أسلحة مشاة محسّنة',
    'General Anwar': 'اللواء أنور', 'Major General Raafat': 'اللواء رأفت',
    'Unassigned': 'غير معيّن', 'Reserves': 'الاحتياطي', 'Training': 'التدريب',
    'Development': 'التطوير', 'Modernization': 'التحديث', 'Politics': 'السياسة',
    'Intelligence': 'المخابرات', 'Air Force': 'القوات الجوية', 'Armed Forces': 'القوات المسلحة',
    'Reputation': 'السمعة', 'Build': 'بناء', 'Details': 'التفاصيل', 'All': 'الكل',
    'Select provinces': 'تحديد ولايات', 'Recruit': 'تجنيد', 'Move': 'تحريك',
    'Construction': 'البناء', 'Clear selection': 'إلغاء التحديد', 'Cancel': 'إلغاء', 'OK': 'تمام'
  };

  var PATTERNS = [
    [/^Wars (\d+)$/, 'حروب $1'],
    [/^Provinces taken (\d+)$/, 'ولايات اتاخدت $1'],
    [/^Treaties broken (\d+)$/, 'معاهدات اتنقضت $1'],
    [/^From (.+) to (.+)$/, function (whole, from, to) {
      return 'من ' + (translate(from) || from) + ' إلى ' + (translate(to) || to);
    }],
    [/^build fortifications in (.*)$/, 'بني تحصينات في $1'],
    [/^Founded (\d+)$/, 'تأسست $1'],
    [/^Income ([+-]?[\d.]+)%$/, 'الدخل $1%'],
    [/^Stability \+(\d+) a month$/, 'الاستقرار +$1 شهريًا'],
    [/^Stability ([+-]?\d+) a month$/, 'الاستقرار $1 شهريًا'],
    [/^(\d{1,2}) ([A-Z][a-z]+) (\d{4})$/, function (whole, day, month, year) {
      return day + ' ' + (MONTHS[month] || month) + ' ' + year;
    }],
    [/^(\d+) provinces$/, '$1 ولاية'],
    [/^(\d+) province$/, '$1 ولاية'],
    [/^Level (\d+) of (\d+)$/, 'المستوى $1 من $2'],
    [/^Power (\d+)$/, 'القوة $1'],
    [/^Members \((\d+)\)$/, 'الأعضاء ($1)'],
    [/^(\d+) of (\d+)$/, '$1 من $2'],
    [/^(\d+) nations with you$/, '$1 دولة معاك'],
    [/^Skill (\d+)$/, 'المهارة $1'],
    [/^Unrest (\d+)$/, 'الاضطرابات $1'],
    [/^Police \((\d+)\)$/, 'الشرطة ($1)'],
    [/^Build short \((\d+)\)$/, 'بناء قصير ($1)'],
    [/^Build long \((\d+)\)$/, 'بناء بعيد ($1)'],
    [/^competence (\d+)$/, 'الكفاءة $1'],
    [/^loyalty (\d+)$/, 'الولاء $1'],
    [/^Turn (\d+)$/, 'دور $1'],
    [/^Army (\d+)$/, 'جيش $1'],
    [/^(\d+) pts$/, '$1 نقطة'],
    [/^(\d+)% army power$/, '$1% قوة الجيش'],
    [/^(\d+) k$/, '$1 ألف'],
    [/^(.*) \(you\)$/, '$1 (أنت)'],
    [/^Switch to(.*)$/, 'تحويل إلى$1'],
    [/^New minister in (.*)$/, 'وزير جديد في $1'],
    [/^Battles (\d+)$/, 'المعارك $1'],
    [/^Step (\d+)$/, 'خطوة $1'],
    [/^Unrest (\d+)$/, 'الاضطرابات $1'],
    [/^(\d+) \/ (\d+)$/, '$1 / $2'],
    [/^([+-]?[\d.,]+)\/mo$/, '$1 شهريًا'],
    [/^Civilian factories (\d+)\/(\d+)$/, 'مصانع مدنية $1/$2'],
    [/^needs 3 provinces with a civilian factory, you have (\d+)$/, 'محتاج 3 ولايات فيها مصنع مدني، عندك $1'],
    [/^Your fleets \((\d+)\)$/, 'أسطولك ($1)'],
    [/^(.+) \($/, function (whole, name) { var hit = translate(name); return (hit || name) + ' ('; }],
    [/^(\d+) nations$/, '$1 دولة'],
    // the count trails the label so an RTL line cannot put the digits on the wrong side of the word
    [/^Countries (\d+)$/, 'عدد الدول $1'],
    [/^(\d+)\s*k$/i, '$1 ألف'],
    [/^(\d+(?:\.\d+)?)\s*[Kk]$/, '$1 ألف'],
    [/^(\d+) ships$/, '$1 سفينة'],
    [/^(\d+) planes$/, '$1 طائرة'],
    [/^(\d+)% army power$/, '$1% قوة الجيش']
  ];

  var NAMES = {};   // nation and province names, registered from the map
  var LATIN = /[A-Za-z]/;
  var ISOLATED = /^bdi$/i;

  function register(pairs) {
    if (!pairs) return;
    for (var key in pairs) if (Object.prototype.hasOwnProperty.call(pairs, key) && key && pairs[key]) NAMES[key] = pairs[key];
  }

  function translate(text) {
    var trimmed = text.trim();
    if (!trimmed) return null;
    if (Object.prototype.hasOwnProperty.call(WORDS, trimmed)) return WORDS[trimmed];
    var bare = trimmed.replace(/\s+/g, ' ');
    if (bare !== trimmed && Object.prototype.hasOwnProperty.call(WORDS, bare)) return WORDS[bare];
    if (/[.!]$/.test(bare) && Object.prototype.hasOwnProperty.call(WORDS, bare.slice(0, -1))) return WORDS[bare.slice(0, -1)];
    if (!/[.!]$/.test(bare) && Object.prototype.hasOwnProperty.call(WORDS, bare + '.')) return WORDS[bare + '.'];
    if (Object.prototype.hasOwnProperty.call(NAMES, trimmed)) return NAMES[trimmed];
    for (var i = 0; i < PATTERNS.length; i++) {
      if (PATTERNS[i][0].test(trimmed)) return trimmed.replace(PATTERNS[i][0], PATTERNS[i][1]);
    }
    // a sentence that is half Arabic already ("تحويل إلىRepublic") still has to finish the job
    if (/[\u0600-\u06FF]/.test(trimmed) && LATIN.test(trimmed)) {
      var tail = trimmed.match(/^(.*?)([A-Z][A-Za-z ]+)$/);
      if (tail) {
        var word = translate(tail[2].trim());
        if (word) return tail[1] + word;
      }
    }
    return null;
  }

  var MONTHS = { January: 'يناير', February: 'فبراير', March: 'مارس', April: 'أبريل', May: 'مايو', June: 'يونيو',
                 July: 'يوليو', August: 'أغسطس', September: 'سبتمبر', October: 'أكتوبر', November: 'نوفمبر', December: 'ديسمبر' };

  // a sentence built from parts ("NATO · 32 members", "Egypt · 1 January 2026") is translated part by part
  function translateComposite(text) {
    var parts = text.split(/\s*·\s*/);
    if (parts.length < 2) return null;
    var changed = false, out = [];
    for (var i = 0; i < parts.length; i++) {
      var hit = translate(parts[i]);
      if (hit) { out.push(hit); changed = true; }
      else {
        var date = parts[i].match(/^(\d{1,2}) ([A-Z][a-z]+) (\d{4})$/);
        if (date && MONTHS[date[2]]) { out.push(date[1] + ' ' + MONTHS[date[2]] + ' ' + date[3]); changed = true; }
        else out.push(parts[i]);
      }
    }
    return changed ? out.join(' · ') : null;
  }

  function translateAny(text) {
    return translate(text) || translateComposite(text);
  }

  function escape(value) {
    return value.replace(/[<>&]/g, function (c) { return { '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]; });
  }

  // Latin runs inside an Arabic sentence are islands: they keep their own order and their punctuation
  function isolate(text) {
    if (!LATIN.test(text)) return null;
    var parts = text.split(/([A-Za-z0-9][A-Za-z0-9 .,:%+\-/()'’]*)/);
    var out = '';
    for (var i = 0; i < parts.length; i++) {
      if (i % 2 === 1) out += '<bdi dir="ltr">' + escape(parts[i]) + '</bdi>';
      else out += escape(parts[i]);
    }
    return out;
  }

  function pass(root) {
    if (!root) return;
    var arabic = global.document.documentElement.getAttribute('lang') === 'ar';
    if (!arabic) return;
    var walker = global.document.createTreeWalker(root, 4 /* SHOW_TEXT */, null);
    var nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      var parent = node.parentNode;
      if (!parent) continue;
      var insideIsland = ISOLATED.test(parent.nodeName);
      var hit = translateAny(node.nodeValue);
      if (hit) {
        // a sentence that was isolated before it was translated goes back to plain Arabic text
        if (insideIsland) parent.replaceWith(global.document.createTextNode(hit));
        else node.nodeValue = hit;
        continue;
      }
      if (insideIsland) continue;
      var html = isolate(node.nodeValue);
      if (html && html !== escape(node.nodeValue)) {
        var holder = global.document.createElement('span');
        holder.innerHTML = html;
        parent.replaceChild(holder, node);
      }
    }
    var attrs = ['title', 'aria-label', 'data-tip', 'placeholder'];
    var elements = [];
    if (root.nodeType === 1) elements.push(root);
    if (root.querySelectorAll) {
      var found = root.querySelectorAll('*');
      for (var f = 0; f < found.length; f++) elements.push(found[f]);
    }
    for (var j = 0; j < elements.length; j++) {
      for (var k = 0; k < attrs.length; k++) {
        var value = elements[j].getAttribute && elements[j].getAttribute(attrs[k]);
        if (!value) continue;
        var bits = value.split('|');
        var done = false;
        for (var b = 0; b < bits.length; b++) {
          var name = translate(bits[b]) || translateComposite(bits[b]);
          if (name) { bits[b] = name; done = true; }
        }
        if (done) elements[j].setAttribute(attrs[k], bits.join('|'));
      }
    }
  }

  global.GSAr = { pass: pass, register: register, words: function () { return WORDS; } };

  // The screen repaints constantly while the clock runs, so the pass is batched: every change in one frame
  // becomes one walk of the screen, never one walk per node.
  var queue = [];
  var timer = null;

  function flush() {
    timer = null;
    if (global.document.documentElement.getAttribute('lang') !== 'ar') { queue = []; return; }
    var roots = queue;
    queue = [];
    for (var i = 0; i < roots.length; i++) {
      var root = roots[i];
      if (!root || !root.isConnected) continue;
      if (root.nodeType !== 1) root = root.parentNode;
      if (!root || !root.isConnected) continue;
      pass(root);
    }
  }

  function enqueue(node) {
    queue.push(node);
    if (queue.length > 40) { flush(); return; }
    if (!timer) timer = global.setTimeout(flush, 120);
  }

  function watch() {
    var observer = new global.MutationObserver(function (records) {
      if (global.document.documentElement.getAttribute('lang') !== 'ar') return;
      for (var i = 0; i < records.length; i++) {
        var record = records[i];
        if (record.type === 'characterData') { if (record.target.parentNode) enqueue(record.target.parentNode); continue; }
        if (record.type === 'attributes') { if (record.target) enqueue(record.target); continue; }
        for (var j = 0; j < record.addedNodes.length; j++) {
          var node = record.addedNodes[j];
          if (node.nodeType === 1) enqueue(node);
          else if (node.nodeType === 3 && node.parentNode) enqueue(node.parentNode);   // textContent writes land here
        }
      }
    });
    observer.observe(global.document.body, {
      childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: ['data-tip', 'title', 'aria-label']
    });
  }

  if (global.document.readyState === 'loading') global.document.addEventListener('DOMContentLoaded', watch);
  else watch();
})(window);
