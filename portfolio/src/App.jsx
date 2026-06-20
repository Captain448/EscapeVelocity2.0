function App() {
  const skills = [
    "HTML",
    "CSS",
    "JavaScript",
    "React",
    "Java",
    "Git",
    "GitHub",
    "Python",
    "AI/ML",
    "NLP",
    "Scikit-Learn",
    "FastAPI",
  ];

  return (
    <div className="min-h-screen bg-[#070b16] text-white">
      {/* Navbar */}
      <nav className="sticky top-0 z-50 border-b border-white/10 bg-[#070b16]/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <h1 className="text-2xl font-bold text-purple-400">
            Ananya Sharma - Portfolio Website
          </h1>

          <div className="hidden gap-8 text-gray-300 md:flex">
            <a href="#skills" className="hover:text-cyan-400">
              Skills
            </a>
            <a href="#projects" className="hover:text-cyan-400">
              Projects
            </a>
            <a href="#contact" className="hover:text-cyan-400">
              Contact
            </a>
          </div>
        </div>
      </nav>

      {/* Hero */}
      <section className="relative overflow-hidden">
        <div className="absolute left-1/2 top-20 h-80 w-80 -translate-x-1/2 rounded-full bg-purple-600/20 blur-[120px]" />

        <div className="mx-auto grid min-h-[85vh] max-w-7xl items-center gap-8 px-6 py-16 md:grid-cols-[1.3fr_0.7fr]">
          <div className="text-center md:text-left">
            <p className="mb-4 text-3xl font-semibold text-cyan-400 md:text-4xl">
              Hi, I'm
            </p>

            <h1 className="whitespace-nowrap bg-gradient-to-r from-pink-500 via-purple-400 to-cyan-400 bg-clip-text text-4xl font-extrabold leading-tight text-transparent md:text-6xl">
  Ananya Sharma
</h1>

            <h2 className="mt-6 text-2xl font-semibold text-gray-200 md:text-4xl">
              Web Developer & AI-ML Enthusiast
            </h2>

            <p className="mx-auto mt-6 max-w-xl text-lg leading-8 text-gray-400 md:mx-0">
              Building modern web applications with a problem-solving mindset while learning AI &
              Machine Learning.
            </p>

            <div className="mt-10 flex flex-wrap justify-center gap-4 md:justify-start">
              <a
                href="#projects"
                className="rounded-xl bg-purple-600 px-6 py-3 font-semibold transition hover:bg-purple-700"
              >
                View Projects
              </a>

              <a
                href="https://github.com/YOUR_GITHUB_USERNAME"
                target="_blank"
                rel="noreferrer"
                className="rounded-xl border border-cyan-400 px-6 py-3 font-semibold transition hover:bg-cyan-400 hover:text-black"
              >
                GitHub
              </a>
            </div>
          </div>

          <div className="hidden items-center justify-center md:flex">
            <div className="flex h-72 w-72 items-center justify-center rounded-[32px] border border-purple-500/20 bg-[#111827] shadow-[0_0_80px_rgba(139,92,246,0.25)]">
              <span className="text-8xl">💻</span>
            </div>
          </div>
        </div>
      </section>

      {/* Skills */}
      <section id="skills" className="mx-auto max-w-6xl px-6 py-16">
        <h2 className="mb-8 text-center text-3xl font-bold md:text-left">
          Tech Stack
        </h2>

        <div className="grid grid-cols-2 gap-4 md:grid-cols-4 lg:grid-cols-7">
          {skills.map((skill) => (
            <div
              key={skill}
              className="rounded-2xl border border-purple-500/20 bg-[#111827] p-4 text-center transition hover:border-cyan-400"
            >
              {skill}
            </div>
          ))}
        </div>
      </section>

      {/* Projects */}
      <section id="projects" className="mx-auto max-w-6xl px-6 py-16">
        <h2 className="mb-8 text-center text-3xl font-bold md:text-left">
          Featured Project
        </h2>

        <div className="rounded-3xl border border-cyan-500/20 bg-[#111827] p-8">
          <h3 className="text-2xl font-semibold">
            EMI & Loan Calculator
          </h3>

          <p className="mt-4 max-w-2xl text-gray-400">
            Calculate monthly EMI, total interest and repayment amount
            instantly with a clean and responsive interface.
          </p>

          <div className="mt-6 flex flex-wrap gap-4">

  <a
    href="https://your-emi-calculator.vercel.app"
    target="_blank"
    rel="noreferrer"
    className="rounded-xl bg-purple-600 px-5 py-3 font-medium transition hover:bg-purple-700"
  >
    Live Demo
  </a>

  <a
    href="https://github.com/YOUR_USERNAME/emi-loan-calculator"
    target="_blank"
    rel="noreferrer"
    className="rounded-xl border border-cyan-400 px-5 py-3 font-medium transition hover:bg-cyan-400 hover:text-black"
  >
    GitHub Repo
  </a>

  <a
    href="https://digitalheroesco.com"
    target="_blank"
    rel="noreferrer"
    className="rounded-xl border border-pink-500 bg-pink-500/10 px-5 py-3 font-medium text-pink-400 transition hover:bg-pink-500 hover:text-white"
  >
    Built for Digital Heroes
  </a>

</div>
        </div>
      </section>

      {/* Footer */}
      <footer
  id="contact"
  className="mt-16 border-t border-white/10 py-10 text-center text-gray-400"
>
  <p className="text-lg font-semibold text-white">
    Ananya Sharma
  </p>

  <p className="mt-3 text-base">
    {/* Contact At:<t></t>&nbsp; */}

    <span className="text-white">
      Email:&nbsp;
    </span>{" "}

    <a
      href="mailto:ananya.23b0101205@abes.ac.in"
      className="text-cyan-400 hover:underline"
    >
           ananya.23b0101205@abes.ac.in
    </a>

    <span className="mx-2 text-gray-500">|</span>

    <a
      href="https://www.linkedin.com/in/ananya-sharma-developer?utm_source=share_via&utm_content=profile&utm_medium=member_android"
      target="_blank"
      rel="noreferrer"
      className="text-cyan-400 hover:underline"
    >
      LinkedIn
    </a>
  </p>
</footer>
    </div>
  );
}

export default App;