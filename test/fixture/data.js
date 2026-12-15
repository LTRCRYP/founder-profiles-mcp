// Synthetic stand-in data for the test page. Every founder, company and source
// below is invented; nothing here is taken from founderprofiles.ai.
//
// Paragraph segments:
//   'text'            a sentence rendered as its own inline element
//   3                 a footnote link to source #3
//   { mixed: [...] }  one inline element mixing text nodes with { em } / { link }
(function () {
  const src = (slug, n, title) => ({ title, url: `https://sources.example/${slug}/${n}` });

  function founder(f) {
    const slug = f.name
      .normalize('NFKD')
      .replace(/[^\w]+/g, '-')
      .toLowerCase();
    const sources = [
      src(slug, 1, `${f.name} | Example Encyclopedia`),
      src(slug, 2, `The early years of ${f.company} | Example Review`),
      src(slug, 3, `Interview: ${f.name} looks back`),
    ];
    // Life events, each followed by a footnote, form the second paragraph.
    const events = f.events.flatMap((sentence, i) => [sentence, (i % 3) + 1]);
    const paragraphs = [
      [
        `${f.name} was born on ${f.born}, in ${f.town}, ${f.country}, the second of three children.`,
        1,
        `The family moved twice before ${f.short} turned ten.`,
        1,
        'Neither move was planned.',
      ],
      events,
      [
        `At school ${f.short} was restless, and happiest when taking things apart.`,
        2,
        { mixed: ['A teacher called the habit ', { em: 'constructive vandalism' }, ', and meant it kindly.'] },
        `"I was not trying to break it," ${f.short} said later. "I wanted to see why it worked."`,
        3,
      ],
      [
        { mixed: ['The first job came through a notice in the ', { link: ['local paper', `https://paper.example/${slug}`] }, ' and paid badly.'] },
        `It did teach ${f.short} how a small firm keeps its books.`,
        2,
      ],
      [
        `${f.company} was founded in ${f.founded.replace(/^.*?(\d{4})$/, '$1')} with borrowed money and one customer.`,
        3,
        `Marker for tests: ${slug}.`,
      ],
    ];
    const plain = paragraphs
      .flat()
      .map((seg) =>
        typeof seg === 'string'
          ? seg
          : typeof seg === 'number'
            ? ''
            : seg.mixed.map((m) => (typeof m === 'string' ? m : m.em || m.link[0])).join(''),
      )
      .join(' ');
    const words = plain.split(/\s+/).filter(Boolean).length;
    return { ...f, slug, sources, paragraphs, words, minutes: Math.max(1, Math.round(words / 230)) };
  }

  const founders = [
    {
      name: 'Mara Okafor', short: 'Mara', company: 'Lumen Loop', decade: '2020s', founded: 'March 3, 2021',
      born: 'June 4, 1996', town: 'Ilorin', country: 'Nigeria', tags: ['AI', 'Africa'],
      events: [
        'The family emigrated to Canada when Mara was eight, and money was tight for years.',
        'As a teenager Mara washed dishes on the graveyard shift at a roadside diner.',
        'Two years into an engineering degree, Mara dropped out to work on the idea full time.',
      ],
    },
    {
      name: 'Jonas Weidel', short: 'Jonas', company: 'Kestrel Works', decade: '2020s', founded: 'June 12, 2022',
      born: 'October 19, 1988', town: 'Graz', country: 'Austria', tags: ['Europe', 'robotics'],
      events: [
        'Jonas taught himself to program in BASIC on a secondhand Commodore 64.',
        'He joined the school chess club and won a regional science fair at fourteen.',
        'He completed a doctorate in control theory before leaving the laboratory for good.',
      ],
    },
    {
      name: 'Priya Nandakumar', short: 'Priya', company: 'Tessel', decade: '2020s', founded: '2020',
      born: 'January 30, 1994', town: 'Coimbatore', country: 'India', tags: ['AI', 'India'],
      events: [
        'Priya skipped two grades and finished school at sixteen.',
        'Her father was a civil engineer and her mother taught chemistry.',
        'A place at Stanford followed, the first time she had travelled alone.',
      ],
    },
    {
      name: 'Théo Marchetti', short: 'Théo', company: 'Atelier Nord', decade: '2020s', founded: 'January 9, 2023',
      born: 'April 2, 1997', town: 'Lille', country: 'France', tags: ['Europe', 'AI'],
      events: [
        'Théo was adopted as an infant and, after a divorce, raised by a single mother.',
        'He dropped out of university after three semesters.',
        'A month at a Zen monastery, he said, taught him more than the lectures had.',
      ],
    },
    {
      name: 'Sam Rivera', short: 'Sam', company: 'Quillbase', decade: '2020s', founded: '2021',
      born: 'August 15, 1990', town: 'Tucson', country: 'Arizona', tags: ['fintech'],
      events: [
        'Sam spent six years on a trading desk at an investment bank.',
        'A first company, a payments app, went bankrupt within eighteen months.',
      ],
    },
    {
      name: 'Ingrid Sørensen', short: 'Ingrid', company: 'Fjordlight', decade: '2020s', founded: 'May 2, 2020',
      born: 'December 1, 1989', town: 'Bodø', country: 'Norway', tags: ['Europe', 'energy'],
      events: [
        'Ingrid was a nationally ranked skier until a knee injury at nineteen.',
        'Her parents ran a family business repairing fishing boats.',
      ],
    },
    // The page's search deliberately does not find this one by name, to exercise the fallback path.
    {
      name: 'Hana & Kenji Mori', short: 'Hana', company: 'Twinleaf', decade: '2020s', founded: '2024',
      born: 'March 21, 1999', town: 'Sendai', country: 'Japan', tags: ['Asia'], nosearch: true,
      events: [
        'The twins spent their evenings modding video games and running a small bulletin board.',
        'Their third co-founder was a university roommate they met in a robotics lab.',
      ],
    },
    {
      name: 'Sam Rivers', short: 'Sam', company: 'Old Mill Software', decade: '1990s', founded: 'October 1, 1994',
      born: 'February 11, 1962', town: 'Leeds', country: 'England', tags: ['software'],
      events: [
        'Sam wrote his first program at eleven on a school terminal.',
        'He served four years in the army as a signals technician.',
      ],
    },
    {
      name: 'Dana Whitlock', short: 'Dana', company: 'Parallax Systems', decade: '1990s', founded: '1997',
      born: 'September 9, 1968', town: 'Cork', country: 'Ireland', tags: ['Europe', 'software'],
      events: [
        'Dana was bullied at school and kept largely to herself.',
        'A physics teacher who lent her textbooks became the mentor she credits most.',
        'The family could not afford university fees, and she studied on a full scholarship.',
      ],
    },
    {
      name: 'Walter Brandt', short: 'Walter', company: 'Brandt Instruments', decade: '1950s', founded: '1957',
      born: 'May 5, 1921', town: 'Dayton', country: 'Ohio', tags: ['hardware'],
      events: [
        'Walter served in the navy as a radio operator during the war.',
        'His father was an electrical engineer at a local works.',
      ],
    },
    {
      name: 'Elias Thornbury', short: 'Elias', company: 'Thornbury-Hale Iron Works', decade: '1870s', founded: '1874',
      born: 'November 23, 1840', town: 'Sheffield', country: 'England', tags: ['Europe', 'steel'],
      events: [
        'Elias lost his father at nine and was raised by his grandmother in real poverty.',
        'At twelve he was apprenticed to a cutler and worked the night shift at the forge.',
      ],
    },
  ].map(founder);

  globalThis.FIXTURE = { founders, defaultFounder: 'Walter Brandt' };
})();
