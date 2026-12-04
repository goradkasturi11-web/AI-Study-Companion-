require('dotenv').config();
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mysql = require('mysql2/promise');
const path = require('path');

const app = express();
const pool = mysql.createPool({
  host: process.env.DB_HOST, user: process.env.DB_USER,
  password: process.env.DB_PASSWORD, database: process.env.DB_NAME || 'ai_study_companion',
  waitForConnections: true, connectionLimit: 10, dateStrings: true
});
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) { console.error('JWT_SECRET missing in .env'); process.exit(1); }

app.use(cors({ origin: process.env.CORS_ORIGIN || 'http://localhost:3000' }));
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ---------- helpers ----------
const ok = (res, data = {}, code = 200) => res.status(code).json({ success: true, data });
const fail = (res, msg, code = 400) => res.status(code).json({ success: false, error: msg });
const wrap = fn => (req, res) => fn(req, res).catch(e => {
  console.error(e); fail(res, 'Internal server error', 500);
});
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isEmail = e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

function auth(req, res, next) {
  const h = req.headers.authorization || '';
  try {
    req.user = jwt.verify(h.startsWith('Bearer ') ? h.slice(7) : '', JWT_SECRET);
    next();
  } catch { fail(res, 'Unauthorized', 401); }
}

// Returns subject id if it belongs to user, null if not provided, false if invalid
async function checkSubject(userId, subjectId, conn = pool) {
  if (subjectId === undefined || subjectId === null || subjectId === '') return null;
  const [r] = await conn.query('SELECT id FROM subjects WHERE id=? AND user_id=?', [subjectId, userId]);
  return r.length ? r[0].id : false;
}

// Recompute cached progress row from real data
async function refreshProgress(userId, conn = pool) {
  const [[a]] = await conn.query(
    'SELECT COUNT(*) n, COALESCE(AVG(percentage),0) avg FROM quiz_attempts WHERE user_id=?', [userId]);
  const [[s]] = await conn.query(
    `SELECT COALESCE(SUM(TIMESTAMPDIFF(MINUTE, start_time, end_time)),0) m
     FROM study_plans WHERE user_id=? AND status='completed'`, [userId]);
  await conn.query(
    `INSERT INTO progress (user_id, quizzes_attempted, average_score, total_study_minutes)
     VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE quizzes_attempted=VALUES(quizzes_attempted),
     average_score=VALUES(average_score), total_study_minutes=VALUES(total_study_minutes)`,
    [userId, a.n, a.avg, s.m]);
}

// ---------- auth ----------
app.post('/api/auth/register', wrap(async (req, res) => {
  const name = str(req.body.name, 100), email = str(req.body.email, 150).toLowerCase();
  const { password, confirmPassword } = req.body;
  if (name.length < 2) return fail(res, 'Name must be at least 2 characters');
  if (!isEmail(email)) return fail(res, 'Enter a valid email address');
  if (typeof password !== 'string' || password.length < 8) return fail(res, 'Password must be at least 8 characters');
  if (password !== confirmPassword) return fail(res, 'Passwords do not match');
  const [ex] = await pool.query('SELECT id FROM users WHERE email=?', [email]);
  if (ex.length) return fail(res, 'Email is already registered', 409);
  const hash = await bcrypt.hash(password, 12);
  const [r] = await pool.query('INSERT INTO users (name,email,password_hash) VALUES (?,?,?)', [name, email, hash]);
  await pool.query('INSERT INTO progress (user_id) VALUES (?)', [r.insertId]);
  ok(res, { message: 'Registration successful' }, 201);
}));

app.post('/api/auth/login', wrap(async (req, res) => {
  const email = str(req.body.email, 150).toLowerCase(), password = req.body.password;
  if (!isEmail(email) || typeof password !== 'string') return fail(res, 'Email and password are required');
  const [u] = await pool.query('SELECT * FROM users WHERE email=?', [email]);
  if (!u.length || !(await bcrypt.compare(password, u[0].password_hash)))
    return fail(res, 'Invalid email or password', 401);
  const token = jwt.sign({ id: u[0].id, name: u[0].name }, JWT_SECRET, { expiresIn: '8h' });
  ok(res, { token, user: { id: u[0].id, name: u[0].name, email: u[0].email } });
}));

// JWT is stateless: logout is completed client-side by discarding the token.
app.post('/api/auth/logout', auth, (req, res) => ok(res, { message: 'Logged out' }));

app.get('/api/auth/profile', auth, wrap(async (req, res) => {
  const [u] = await pool.query('SELECT id,name,email,created_at FROM users WHERE id=?', [req.user.id]);
  if (!u.length) return fail(res, 'User not found', 404);
  ok(res, u[0]);
}));

// ---------- subjects ----------
app.get('/api/subjects', auth, wrap(async (req, res) => {
  const [r] = await pool.query(
    `SELECT s.*, (SELECT COUNT(*) FROM notes n WHERE n.subject_id=s.id) note_count,
     (SELECT COUNT(*) FROM study_plans p WHERE p.subject_id=s.id) plan_count,
     (SELECT COUNT(*) FROM quizzes q WHERE q.subject_id=s.id) quiz_count
     FROM subjects s WHERE s.user_id=? ORDER BY s.subject_name`, [req.user.id]);
  ok(res, r);
}));
app.get('/api/subjects/:id', auth, wrap(async (req, res) => {
  const [s] = await pool.query('SELECT * FROM subjects WHERE id=? AND user_id=?', [req.params.id, req.user.id]);
  if (!s.length) return fail(res, 'Subject not found', 404);
  const [notes] = await pool.query('SELECT id,title,updated_at FROM notes WHERE subject_id=? AND user_id=? ORDER BY updated_at DESC', [req.params.id, req.user.id]);
  const [plans] = await pool.query('SELECT id,title,plan_date,status FROM study_plans WHERE subject_id=? AND user_id=? ORDER BY plan_date DESC', [req.params.id, req.user.id]);
  ok(res, { ...s[0], notes, plans });
}));
app.post('/api/subjects', auth, wrap(async (req, res) => {
  const name = str(req.body.subject_name, 100), desc = str(req.body.description, 2000);
  if (!name) return fail(res, 'Subject name is required');
  try {
    const [r] = await pool.query('INSERT INTO subjects (user_id,subject_name,description) VALUES (?,?,?)', [req.user.id, name, desc]);
    ok(res, { id: r.insertId }, 201);
  } catch (e) { if (e.code === 'ER_DUP_ENTRY') return fail(res, 'Subject already exists', 409); throw e; }
}));
app.put('/api/subjects/:id', auth, wrap(async (req, res) => {
  const name = str(req.body.subject_name, 100), desc = str(req.body.description, 2000);
  if (!name) return fail(res, 'Subject name is required');
  try {
    const [r] = await pool.query('UPDATE subjects SET subject_name=?, description=? WHERE id=? AND user_id=?', [name, desc, req.params.id, req.user.id]);
    if (!r.affectedRows) return fail(res, 'Subject not found', 404);
    ok(res, { message: 'Updated' });
  } catch (e) { if (e.code === 'ER_DUP_ENTRY') return fail(res, 'Subject already exists', 409); throw e; }
}));
app.delete('/api/subjects/:id', auth, wrap(async (req, res) => {
  const [r] = await pool.query('DELETE FROM subjects WHERE id=? AND user_id=?', [req.params.id, req.user.id]);
  if (!r.affectedRows) return fail(res, 'Subject not found', 404);
  ok(res, { message: 'Deleted' });
}));

// ---------- notes ----------
app.get('/api/notes', auth, wrap(async (req, res) => {
  const where = ['n.user_id=?'], p = [req.user.id];
  if (req.query.subject_id) { where.push('n.subject_id=?'); p.push(req.query.subject_id); }
  if (req.query.q) { where.push('(n.title LIKE ? OR n.content LIKE ?)'); const q = `%${str(req.query.q, 100)}%`; p.push(q, q); }
  const [r] = await pool.query(
    `SELECT n.*, s.subject_name FROM notes n LEFT JOIN subjects s ON s.id=n.subject_id
     WHERE ${where.join(' AND ')} ORDER BY n.updated_at DESC`, p);
  ok(res, r);
}));
app.get('/api/notes/:id', auth, wrap(async (req, res) => {
  const [r] = await pool.query('SELECT * FROM notes WHERE id=? AND user_id=?', [req.params.id, req.user.id]);
  if (!r.length) return fail(res, 'Note not found', 404);
  ok(res, r[0]);
}));
app.post('/api/notes', auth, wrap(async (req, res) => {
  const title = str(req.body.title, 200);
  if (!title) return fail(res, 'Title is required');
  const sid = await checkSubject(req.user.id, req.body.subject_id);
  if (sid === false) return fail(res, 'Invalid subject');
  const [r] = await pool.query('INSERT INTO notes (user_id,subject_id,title,content) VALUES (?,?,?,?)',
    [req.user.id, sid, title, str(req.body.content, 200000)]);
  ok(res, { id: r.insertId }, 201);
}));
app.put('/api/notes/:id', auth, wrap(async (req, res) => {
  const title = str(req.body.title, 200);
  if (!title) return fail(res, 'Title is required');
  const sid = await checkSubject(req.user.id, req.body.subject_id);
  if (sid === false) return fail(res, 'Invalid subject');
  const [r] = await pool.query('UPDATE notes SET subject_id=?, title=?, content=? WHERE id=? AND user_id=?',
    [sid, title, str(req.body.content, 200000), req.params.id, req.user.id]);
  if (!r.affectedRows) return fail(res, 'Note not found', 404);
  ok(res, { message: 'Updated' });
}));
app.delete('/api/notes/:id', auth, wrap(async (req, res) => {
  const [r] = await pool.query('DELETE FROM notes WHERE id=? AND user_id=?', [req.params.id, req.user.id]);
  if (!r.affectedRows) return fail(res, 'Note not found', 404);
  ok(res, { message: 'Deleted' });
}));

// ---------- study planner ----------
const STATUSES = ['pending', 'in_progress', 'completed'];
function parsePlan(b) {
  const title = str(b.title, 200), date = str(b.plan_date, 10), st = str(b.start_time, 8), et = str(b.end_time, 8);
  if (!title) return { err: 'Title is required' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { err: 'Valid date is required' };
  if (!/^\d{2}:\d{2}(:\d{2})?$/.test(st) || !/^\d{2}:\d{2}(:\d{2})?$/.test(et)) return { err: 'Valid start and end times are required' };
  if (et <= st) return { err: 'End time must be after start time' };
  const status = b.status || 'pending';
  if (!STATUSES.includes(status)) return { err: 'Invalid status' };
  return { title, date, st, et, status, desc: str(b.description, 2000) };
}
app.get('/api/plans', auth, wrap(async (req, res) => {
  const where = ['p.user_id=?'], p = [req.user.id];
  if (req.query.status) { where.push('p.status=?'); p.push(req.query.status); }
  if (req.query.from) { where.push('p.plan_date>=?'); p.push(req.query.from); }
  if (req.query.to) { where.push('p.plan_date<=?'); p.push(req.query.to); }
  const [r] = await pool.query(
    `SELECT p.*, s.subject_name FROM study_plans p LEFT JOIN subjects s ON s.id=p.subject_id
     WHERE ${where.join(' AND ')} ORDER BY p.plan_date, p.start_time`, p);
  ok(res, r);
}));
app.post('/api/plans', auth, wrap(async (req, res) => {
  const v = parsePlan(req.body); if (v.err) return fail(res, v.err);
  const sid = await checkSubject(req.user.id, req.body.subject_id);
  if (sid === false) return fail(res, 'Invalid subject');
  const [r] = await pool.query(
    `INSERT INTO study_plans (user_id,subject_id,title,description,plan_date,start_time,end_time,status,completed_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [req.user.id, sid, v.title, v.desc, v.date, v.st, v.et, v.status, v.status === 'completed' ? new Date() : null]);
  await refreshProgress(req.user.id);
  ok(res, { id: r.insertId }, 201);
}));
app.put('/api/plans/:id', auth, wrap(async (req, res) => {
  const v = parsePlan(req.body); if (v.err) return fail(res, v.err);
  const sid = await checkSubject(req.user.id, req.body.subject_id);
  if (sid === false) return fail(res, 'Invalid subject');
  const [r] = await pool.query(
    `UPDATE study_plans SET subject_id=?, title=?, description=?, plan_date=?, start_time=?, end_time=?, status=?,
     completed_at=IF(?='completed', COALESCE(completed_at, NOW()), NULL) WHERE id=? AND user_id=?`,
    [sid, v.title, v.desc, v.date, v.st, v.et, v.status, v.status, req.params.id, req.user.id]);
  if (!r.affectedRows) return fail(res, 'Plan not found', 404);
  await refreshProgress(req.user.id);
  ok(res, { message: 'Updated' });
}));
app.patch('/api/plans/:id/status', auth, wrap(async (req, res) => {
  if (!STATUSES.includes(req.body.status)) return fail(res, 'Invalid status');
  const [r] = await pool.query(
    `UPDATE study_plans SET status=?, completed_at=IF(?='completed', COALESCE(completed_at, NOW()), NULL)
     WHERE id=? AND user_id=?`, [req.body.status, req.body.status, req.params.id, req.user.id]);
  if (!r.affectedRows) return fail(res, 'Plan not found', 404);
  await refreshProgress(req.user.id);
  ok(res, { message: 'Status updated' });
}));
app.delete('/api/plans/:id', auth, wrap(async (req, res) => {
  const [r] = await pool.query('DELETE FROM study_plans WHERE id=? AND user_id=?', [req.params.id, req.user.id]);
  if (!r.affectedRows) return fail(res, 'Plan not found', 404);
  await refreshProgress(req.user.id);
  ok(res, { message: 'Deleted' });
}));
// ---------- quiz catalogue and built-in practice ----------
const QUIZ_CATALOG = {
  'Java': ['OOP and Classes','Inheritance and Polymorphism','Exception Handling','Collections Framework','Multithreading'],
  'Data Structures': ['Arrays and Strings','Linked Lists','Stacks and Queues','Trees and Graphs','Searching and Sorting'],
  'DBMS': ['SQL Queries','Keys and Constraints','Normalization','Transactions and ACID','Joins and Subqueries'],
  'Web Development': ['HTML','CSS','JavaScript','DOM Manipulation','Responsive Design'],
  'Computer Networks': ['OSI Model','TCP/IP','Network Devices','Protocols','IP Addressing'],
  'Operating Systems': ['Processes and Threads','CPU Scheduling','Memory Management','Deadlocks','File Systems'],
  'Computer Organization / COA': ['CPU Architecture','Memory Hierarchy','Instruction Cycle','Addressing Modes','I/O Organization'],
  'Software Engineering': ['SDLC Models','Software Testing','Requirements Engineering','UML and Design','Agile Methodology'],
  'Python': ['Python Basics','Functions and Modules','OOP in Python','Collections','Exception Handling'],
  'AI & ML': ['AI Fundamentals','Machine Learning Basics','Supervised Learning','Neural Networks','Model Evaluation']
};

const BUILTIN_QUIZZES = {
  'Java': [
    ['Which OOP concept bundles data and methods together?',['Encapsulation','Inheritance','Compilation','Iteration'],'A'],
    ['Which keyword creates a subclass in Java?',['implements','extends','inherits','superclass'],'B'],
    ['Which block normally handles an exception?',['try','catch','throw','final'],'B'],
    ['Which collection maintains insertion order and allows duplicates?',['HashSet','TreeSet','ArrayList','HashMap'],'C'],
    ['Which method is the entry point of a Java thread task?',['start()','run()','begin()','execute()'],'B']
  ],
  'Data Structures': [
    ['Which data structure follows LIFO?',['Queue','Stack','Tree','Graph'],'B'],
    ['Which structure uses FIFO order?',['Stack','Queue','Heap','Graph'],'B'],
    ['What is the index of the first element in a Java array?',['1','-1','0','Depends on size'],'C'],
    ['Which traversal visits left subtree, root, then right subtree?',['Preorder','Postorder','Inorder','Level order'],'C'],
    ['Which algorithm repeatedly divides the search interval in half?',['Linear search','Binary search','Bubble sort','DFS'],'B']
  ],
  'DBMS': [
    ['What does SQL stand for?',['Structured Query Language','Simple Question List','Sequential Query Logic','System Query Link'],'A'],
    ['Which key uniquely identifies each row?',['Foreign key','Primary key','Alternate table','Composite view'],'B'],
    ['Which normal form removes partial dependency?',['1NF','2NF','3NF','BCNF only'],'B'],
    ['Which SQL command retrieves data?',['UPDATE','INSERT','SELECT','DELETE'],'C'],
    ['What does ACID property Atomicity mean?',['All or nothing','Data is encrypted','Queries are fast','Tables are sorted'],'A']
  ],
  'Web Development': [
    ['Which HTML element creates a hyperlink?',['<link>','<a>','<href>','<url>'],'B'],
    ['Which CSS property changes text color?',['font-style','background','color','text-decoration'],'C'],
    ['Which keyword declares a block-scoped variable in JavaScript?',['var','let','define','dim'],'B'],
    ['What does DOM stand for?',['Document Object Model','Data Object Method','Digital Ordinance Model','Document Oriented Mode'],'A'],
    ['Which CSS layout is designed for one-dimensional layouts?',['Grid','Flexbox','Float','Table'],'B']
  ],
  'Computer Networks': [
    ['How many layers are in the OSI model?',['4','5','7','8'],'C'],
    ['Which protocol is connection-oriented?',['UDP','TCP','IP','DNS'],'B'],
    ['Which device forwards packets between networks?',['Hub','Switch','Router','Repeater'],'C'],
    ['What does DNS translate?',['IP to MAC only','Domain names to IP addresses','HTML to CSS','Files to folders'],'B'],
    ['Which layer handles end-to-end transport?',['Physical','Network','Transport','Session'],'C']
  ],
  'Operating Systems': [
    ['A program in execution is called a:',['Process','File','Compiler','Folder'],'A'],
    ['Which scheduling algorithm uses a time quantum?',['FCFS','Round Robin','SJF','Priority only'],'B'],
    ['Which memory is generally fastest?',['Hard disk','RAM','Cache','Optical disk'],'C'],
    ['Deadlock requires how many Coffman conditions?',['2','3','4','5'],'C'],
    ['Which is a type of operating system?',['Relational','Real-time','Markup','Object-oriented database'],'B']
  ],
  'Computer Organization / COA': [
    ['Which unit performs arithmetic and logical operations?',['CU','ALU','RAM','Cache'],'B'],
    ['What does CPU stand for?',['Central Processing Unit','Computer Primary Utility','Core Program Unit','Central Power User'],'A'],
    ['Which memory is volatile?',['ROM','Flash','RAM','DVD'],'C'],
    ['What is the first step in the instruction cycle?',['Execute','Fetch','Store','Decode'],'B'],
    ['Which is the smallest unit of data?',['Byte','Bit','Word','Nibble'],'B']
  ],
  'Software Engineering': [
    ['What does SDLC stand for?',['Software Development Life Cycle','System Data Link Control','Software Design Logic Code','Source Development Level Cycle'],'A'],
    ['Which testing checks individual components?',['System testing','Unit testing','Acceptance testing','Load testing'],'B'],
    ['Which model follows repeated development cycles?',['Waterfall','Iterative','Big Bang only','V-model only'],'B'],
    ['What is the purpose of requirements analysis?',['Choose colors','Understand system needs','Write machine code','Deploy database'],'B'],
    ['Which Agile framework uses sprints?',['Scrum','Waterfall','Spiral only','RAD only'],'A']
  ],
  'Python': [
    ['Which symbol starts a comment in Python?',['//','#','<!--','/*'],'B'],
    ['Which type stores key-value pairs?',['list','tuple','dict','set'],'C'],
    ['Which keyword defines a function?',['func','function','def','method'],'C'],
    ['Which collection is immutable?',['list','set','dictionary','tuple'],'D'],
    ['Which block handles exceptions?',['catch','except','error','final'],'B']
  ],
  'AI & ML': [
    ['What is the goal of machine learning?',['Learn patterns from data','Replace all databases','Only store files','Design web pages'],'A'],
    ['Which is supervised learning?',['Clustering','Classification with labelled data','Dimensionality reduction only','Random storage'],'B'],
    ['Which algorithm is commonly used for classification?',['Decision tree','K-means only','Apriori only','PageRank only'],'A'],
    ['What is a neural network inspired by?',['Computer networks','Human brain neurons','File systems','Sorting algorithms'],'B'],
    ['What is overfitting?',['Model performs well on unseen data','Model memorizes training data and generalizes poorly','Data is missing','Training stops early'],'B']
  ]
};

app.get('/api/quizzes/catalog', auth, (req, res) =>
  ok(res, Object.entries(QUIZ_CATALOG).map(([subject, topics]) => ({ subject, topics })))
);

app.post('/api/quizzes/builtin', auth, wrap(async (req, res) => {
  const subject = str(req.body.subject, 100), topic = str(req.body.topic, 120);
  if (!BUILTIN_QUIZZES[subject] || !QUIZ_CATALOG[subject]?.includes(topic))
    return fail(res, 'Choose a valid subject and topic');

  const [sr] = await pool.query(
    'SELECT id FROM subjects WHERE user_id=? AND subject_name=? LIMIT 1',
    [req.user.id, subject]
  );

  const questions = BUILTIN_QUIZZES[subject].map(([question, options, correct_option]) => ({
    question,
    option_a: options[0],
    option_b: options[1],
    option_c: options[2],
    option_d: options[3],
    correct_option
  }));

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const title = `${subject} – ${topic} (Built-in)`;
    const [r] = await conn.query(
      'INSERT INTO quizzes (user_id,subject_id,title,total_questions) VALUES (?,?,?,?)',
      [req.user.id, sr.length ? sr[0].id : null, title, questions.length]
    );

    await conn.query(
      'INSERT INTO quiz_questions (quiz_id,question,option_a,option_b,option_c,option_d,correct_option) VALUES ?',
      [questions.map(q => [
        r.insertId, q.question, q.option_a, q.option_b,
        q.option_c, q.option_d, q.correct_option
      ])]
    );

    await conn.commit();

    const [created] = await pool.query(
      'SELECT * FROM quizzes WHERE id=? AND user_id=?',
      [r.insertId, req.user.id]
    );
    const [qs] = await pool.query(
      'SELECT id,quiz_id,question,option_a,option_b,option_c,option_d FROM quiz_questions WHERE quiz_id=? ORDER BY id',
      [r.insertId]
    );

    ok(res, { ...created[0], questions: qs }, 201);
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}));

// ---------- quizzes ----------
const OPTS = ['A', 'B', 'C', 'D'];

function parseQuestions(qs) {
  if (!Array.isArray(qs) || !qs.length || qs.length > 100) return null;
  const out = [];

  for (const q of qs) {
    const row = [
      str(q.question, 2000),
      str(q.option_a, 500),
      str(q.option_b, 500),
      str(q.option_c, 500),
      str(q.option_d, 500),
      str(q.correct_option, 1).toUpperCase()
    ];

    if (row.slice(0, 5).some(x => !x) || !OPTS.includes(row[5])) return null;
    out.push(row);
  }

  return out;
}

app.get('/api/quizzes', auth, wrap(async (req, res) => {
  const [r] = await pool.query(
    `SELECT q.*, s.subject_name,
     (SELECT COUNT(*) FROM quiz_attempts a WHERE a.quiz_id=q.id) attempts
     FROM quizzes q LEFT JOIN subjects s ON s.id=q.subject_id
     WHERE q.user_id=? ORDER BY q.created_at DESC`,
    [req.user.id]
  );
  ok(res, r);
}));

// attempt history (declared before /:id)
app.get('/api/quizzes/history/all', auth, wrap(async (req, res) => {
  const [r] = await pool.query(
    `SELECT a.*, q.title FROM quiz_attempts a JOIN quizzes q ON q.id=a.quiz_id
     WHERE a.user_id=? ORDER BY a.attempted_at DESC`,
    [req.user.id]
  );
  ok(res, r);
}));

app.get('/api/quizzes/attempts/:attemptId', auth, wrap(async (req, res) => {
  const [a] = await pool.query(
    'SELECT a.*, q.title FROM quiz_attempts a JOIN quizzes q ON q.id=a.quiz_id WHERE a.id=? AND a.user_id=?',
    [req.params.attemptId, req.user.id]
  );

  if (!a.length) return fail(res, 'Attempt not found', 404);

  const [ans] = await pool.query(
    `SELECT qa.selected_option, qa.is_correct, qq.question, qq.option_a, qq.option_b, qq.option_c, qq.option_d, qq.correct_option
     FROM quiz_answers qa JOIN quiz_questions qq ON qq.id=qa.question_id
     WHERE qa.attempt_id=? ORDER BY qq.id`,
    [req.params.attemptId]
  );

  ok(res, { ...a[0], answers: ans });
}));

// Quiz for editing (includes answers) vs. for attempting (answers hidden)
app.get('/api/quizzes/:id', auth, wrap(async (req, res) => {
  const [q] = await pool.query(
    'SELECT * FROM quizzes WHERE id=? AND user_id=?',
    [req.params.id, req.user.id]
  );

  if (!q.length) return fail(res, 'Quiz not found', 404);

  const cols = req.query.mode === 'edit'
    ? '*'
    : 'id,quiz_id,question,option_a,option_b,option_c,option_d';

  const [qs] = await pool.query(
    `SELECT ${cols} FROM quiz_questions WHERE quiz_id=? ORDER BY id`,
    [req.params.id]
  );

  ok(res, { ...q[0], questions: qs });
}));

app.post('/api/quizzes', auth, wrap(async (req, res) => {
  const title = str(req.body.title, 200);
  if (!title) return fail(res, 'Title is required');

  const qs = parseQuestions(req.body.questions);
  if (!qs) return fail(res, 'Provide at least one valid question (4 options and a correct answer A-D)');

  const sid = await checkSubject(req.user.id, req.body.subject_id);
  if (sid === false) return fail(res, 'Invalid subject');

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [r] = await conn.query(
      'INSERT INTO quizzes (user_id,subject_id,title,total_questions) VALUES (?,?,?,?)',
      [req.user.id, sid, title, qs.length]
    );

    await conn.query(
      'INSERT INTO quiz_questions (quiz_id,question,option_a,option_b,option_c,option_d,correct_option) VALUES ?',
      [qs.map(q => [r.insertId, ...q])]
    );

    await conn.commit();
    ok(res, { id: r.insertId }, 201);
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}));

app.put('/api/quizzes/:id', auth, wrap(async (req, res) => {
  const title = str(req.body.title, 200);
  if (!title) return fail(res, 'Title is required');

  const qs = parseQuestions(req.body.questions);
  if (!qs) return fail(res, 'Provide at least one valid question');

  const sid = await checkSubject(req.user.id, req.body.subject_id);
  if (sid === false) return fail(res, 'Invalid subject');

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [r] = await conn.query(
      'UPDATE quizzes SET title=?, subject_id=?, total_questions=? WHERE id=? AND user_id=?',
      [title, sid, qs.length, req.params.id, req.user.id]
    );

    if (!r.affectedRows) {
      await conn.rollback();
      return fail(res, 'Quiz not found', 404);
    }

    // Replacing questions removes old per-question answers; attempt scores are kept.
    await conn.query('DELETE FROM quiz_questions WHERE quiz_id=?', [req.params.id]);

    await conn.query(
      'INSERT INTO quiz_questions (quiz_id,question,option_a,option_b,option_c,option_d,correct_option) VALUES ?',
      [qs.map(q => [req.params.id, ...q])]
    );

    await conn.commit();
    ok(res, { message: 'Updated' });
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}));

app.delete('/api/quizzes/:id', auth, wrap(async (req, res) => {
  const [r] = await pool.query(
    'DELETE FROM quizzes WHERE id=? AND user_id=?',
    [req.params.id, req.user.id]
  );

  if (!r.affectedRows) return fail(res, 'Quiz not found', 404);
  await refreshProgress(req.user.id);
  ok(res, { message: 'Deleted' });
}));

// Submit: score is computed on the server; client never sends correctness.
app.post('/api/quizzes/:id/attempt', auth, wrap(async (req, res) => {
  const [q] = await pool.query(
    'SELECT id FROM quizzes WHERE id=? AND user_id=?',
    [req.params.id, req.user.id]
  );

  if (!q.length) return fail(res, 'Quiz not found', 404);

  const [qs] = await pool.query(
    'SELECT id, correct_option FROM quiz_questions WHERE quiz_id=?',
    [req.params.id]
  );

  if (!qs.length) return fail(res, 'Quiz has no questions');

  const given = req.body.answers && typeof req.body.answers === 'object'
    ? req.body.answers
    : {};

  const time = Math.max(0, Math.min(parseInt(req.body.time_taken_seconds) || 0, 86400));
  let score = 0;

  const rows = qs.map(x => {
    const sel = OPTS.includes(String(given[x.id]).toUpperCase())
      ? String(given[x.id]).toUpperCase()
      : null;

    const correct = sel === x.correct_option;
    if (correct) score++;

    return { qid: x.id, sel, correct };
  });

  const pct = Math.round((score / qs.length) * 10000) / 100;
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    const [a] = await conn.query(
      'INSERT INTO quiz_attempts (user_id,quiz_id,score,total,percentage,time_taken_seconds) VALUES (?,?,?,?,?,?)',
      [req.user.id, req.params.id, score, qs.length, pct, time]
    );

    await conn.query(
      'INSERT INTO quiz_answers (attempt_id,question_id,selected_option,is_correct) VALUES ?',
      [rows.map(r => [a.insertId, r.qid, r.sel, r.correct ? 1 : 0])]
    );

    await refreshProgress(req.user.id, conn);
    await conn.commit();

    ok(res, { attempt_id: a.insertId, score, total: qs.length, percentage: pct }, 201);
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}));
// ---------- dashboard & analytics ----------
app.get('/api/dashboard', auth, wrap(async (req, res) => {
  const u = req.user.id;
  const one = async (sql, p = [u]) => (await pool.query(sql, p))[0];

  const [[c]] = await pool.query(
    `SELECT (SELECT COUNT(*) FROM subjects WHERE user_id=?) subjects,
            (SELECT COUNT(*) FROM notes WHERE user_id=?) notes,
            (SELECT COUNT(*) FROM study_plans WHERE user_id=? AND status<>'completed') pending_tasks,
            (SELECT COUNT(*) FROM study_plans WHERE user_id=? AND status='completed') completed_tasks,
            (SELECT COUNT(*) FROM quiz_attempts WHERE user_id=?) quizzes_attempted,
            (SELECT COALESCE(AVG(percentage),0) FROM quiz_attempts WHERE user_id=?) average_score`,
    [u, u, u, u, u, u]
  );

  const total = c.pending_tasks + c.completed_tasks;

  const upcoming = await one(
    `SELECT p.id,p.title,p.plan_date,p.start_time,p.end_time,p.status,s.subject_name
     FROM study_plans p LEFT JOIN subjects s ON s.id=p.subject_id
     WHERE p.user_id=? AND p.status<>'completed' AND p.plan_date>=CURDATE()
     ORDER BY p.plan_date,p.start_time LIMIT 5`
  );

  const recent = await one(
    `(SELECT 'note' type, title, updated_at at FROM notes WHERE user_id=?)
     UNION ALL
     (SELECT 'quiz' type, CONCAT('Attempted: ', q.title), a.attempted_at
      FROM quiz_attempts a JOIN quizzes q ON q.id=a.quiz_id WHERE a.user_id=?)
     UNION ALL
     (SELECT 'task' type, CONCAT('Completed: ', title), completed_at
      FROM study_plans WHERE user_id=? AND status='completed' AND completed_at IS NOT NULL)
     ORDER BY at DESC LIMIT 8`,
    [u, u, u]
  );

  ok(res, {
    ...c,
    average_score: Math.round(c.average_score * 10) / 10,
    overall_progress: total ? Math.round((c.completed_tasks / total) * 100) : 0,
    upcoming,
    recent
  });
}));

app.get('/api/progress', auth, wrap(async (req, res) => {
  const u = req.user.id;
  await refreshProgress(u);

  const [[p]] = await pool.query(
    'SELECT quizzes_attempted, average_score, total_study_minutes FROM progress WHERE user_id=?',
    [u]
  );

  const [[done]] = await pool.query(
    "SELECT COUNT(*) n FROM study_plans WHERE user_id=? AND status='completed'",
    [u]
  );

  const [bySubject] = await pool.query(
    `SELECT s.subject_name, COUNT(p.id) total, SUM(p.status='completed') completed,
     COALESCE(SUM(IF(p.status='completed', TIMESTAMPDIFF(MINUTE,p.start_time,p.end_time),0)),0) minutes
     FROM subjects s LEFT JOIN study_plans p ON p.subject_id=s.id
     WHERE s.user_id=? GROUP BY s.id ORDER BY s.subject_name`,
    [u]
  );

  const [weekly] = await pool.query(
    `SELECT plan_date date, SUM(TIMESTAMPDIFF(MINUTE,start_time,end_time)) minutes
     FROM study_plans
     WHERE user_id=? AND status='completed'
     AND plan_date>=DATE_SUB(CURDATE(), INTERVAL 6 DAY)
     AND plan_date<=CURDATE()
     GROUP BY plan_date ORDER BY plan_date`,
    [u]
  );

  const [monthly] = await pool.query(
    `SELECT DATE_FORMAT(attempted_at,'%Y-%m') month,
     ROUND(AVG(percentage),1) avg_score, COUNT(*) attempts
     FROM quiz_attempts WHERE user_id=?
     GROUP BY month ORDER BY month DESC LIMIT 6`,
    [u]
  );

  const [[cons]] = await pool.query(
    `SELECT COUNT(DISTINCT plan_date) days FROM study_plans
     WHERE user_id=? AND status='completed'
     AND plan_date>=DATE_SUB(CURDATE(), INTERVAL 29 DAY)
     AND plan_date<=CURDATE()`,
    [u]
  );

  ok(res, {
    ...p,
    completed_tasks: done.n,
    subjects: bySubject,
    weekly,
    monthly: monthly.reverse(),
    consistency_percent: Math.round((cons.days / 30) * 100),
    active_days_last_30: cons.days
  });
}));

// ---------- AI assistant ----------
const AI_MODES = {
  'Explain Topic': 'Explain the topic in simple beginner-friendly language, with an example and a short recap.',
  'Exam Preparation': 'Prepare an exam-focused answer with clear definitions and important points. Use headings and suitable 2/5/10-mark depth based on the request.',
  'Code Helper': 'Help with programming, debugging and code explanation. Give runnable code when useful and explain it simply.',
  'Short Notes': 'Create concise, well-organized study notes with headings and key points.',
  'Viva Preparation': 'Give simple oral-exam questions and answers, with easy examples.',
  'Practice Mode': 'Teach interactively: ask one practice question at a time and explain the answer after the student responds.'
};

const AI_SYSTEM = 'You are a helpful study assistant for college students. Explain clearly, use simple language, and be accurate. If unsure, say so.';

app.get('/api/ai/history', auth, wrap(async (req, res) => {
  const [r] = await pool.query(
    'SELECT role,message,created_at FROM chat_history WHERE user_id=? ORDER BY id DESC LIMIT 50',
    [req.user.id]
  );
  ok(res, r.reverse());
}));

// Gemini retry helper: retries temporary overload (503) and rate-limit (429) errors.
const GEMINI_MAX_RETRIES = 3;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function geminiFetchWithRetry(url, options) {
  let r;
  for (let attempt = 0; attempt <= GEMINI_MAX_RETRIES; attempt++) {
    r = await fetch(url, options);
    if (r.status !== 503 && r.status !== 429) return r;
    if (attempt === GEMINI_MAX_RETRIES) break;

    // Short backoff: 1s, 2s, 3s. Respect a small Retry-After hint if Gemini sends one.
    let delay = 1000 * (attempt + 1);
    const hint = Number(r.headers.get('retry-after'));
    if (Number.isFinite(hint) && hint > 0) delay = Math.min(Math.max(delay, hint * 1000), 5000);

    console.warn(`Gemini returned ${r.status}; retry ${attempt + 1}/${GEMINI_MAX_RETRIES} in ${delay}ms`);
    try { await r.arrayBuffer(); } catch (_) {} // release the connection before retrying
    await sleep(delay);
  }
  return r;
}

// Gemini AI Assistant
app.post('/api/ai/chat', auth, wrap(async (req, res) => {
  const message = str(req.body.message, 4000);
  if (!message) return fail(res, 'Message is required');

  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    return fail(
      res,
      'The AI assistant is not configured. Add GEMINI_API_KEY to your server .env file and restart the server.',
      503
    );
  }

  const [hist] = await pool.query(
    'SELECT role,message FROM chat_history WHERE user_id=? ORDER BY id DESC LIMIT 10',
    [req.user.id]
  );

  const mode = AI_MODES[str(req.body.mode, 40)] || '';
  const systemPrompt = AI_SYSTEM + (mode ? '\n\nCurrent study mode: ' + mode : '');

  // Gemini uses "model" for assistant turns; the database keeps "assistant".
  const contents = hist.reverse().map(h => ({
    role: h.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: h.message }]
  }));

  contents.push({ role: 'user', parts: [{ text: message }] });

  const model = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
  let reply;

  try {
    const r = await geminiFetchWithRetry(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents,
          generationConfig: {
            maxOutputTokens: 1200,
            temperature: 0.7
          }
        })
      }
    );

    const data = await r.json().catch(() => ({}));

    if (!r.ok) {
      console.error('Gemini API error:', r.status, JSON.stringify(data).slice(0, 1000));

      if (r.status === 400) {
        return fail(res, 'Gemini could not process this request. Check the model setting or try a shorter message.', 502);
      }

      if (r.status === 401 || r.status === 403) {
        return fail(res, 'Gemini rejected the API key. Check that GEMINI_API_KEY is correct and the Gemini API is enabled for its Google project.', 502);
      }

      if (r.status === 429) {
        return fail(res, 'The AI assistant is very busy right now (usage limit reached). Please wait a minute and try again.', 429);
      }

      if (r.status === 503) {
        return fail(res, 'The AI assistant is temporarily busy. We tried a few times but could not reach it. Please try again in a moment.', 503);
      }

      return fail(res, 'Gemini is temporarily unavailable. Please try again later.', 502);
    }

    reply = (data.candidates?.[0]?.content?.parts || [])
      .map(part => part.text || '')
      .join('\n')
      .trim();

    if (!reply) {
      console.error('Gemini returned no text:', JSON.stringify(data.promptFeedback || {}).slice(0, 500));
      return fail(res, 'Gemini did not return a text response. Please try asking in a different way.', 502);
    }

  } catch (e) {
    console.error('Gemini request failed:', e.message);
    return fail(res, 'The Gemini AI service is currently unavailable. Please try again later.', 502);
  }

  await pool.query(
    'INSERT INTO chat_history (user_id,role,message) VALUES (?,?,?),(?,?,?)',
    [req.user.id, 'user', message, req.user.id, 'assistant', reply]
  );

  ok(res, { reply });
}));

app.delete('/api/ai/history', auth, wrap(async (req, res) => {
  await pool.query('DELETE FROM chat_history WHERE user_id=?', [req.user.id]);
  ok(res, { message: 'Cleared' });
}));

app.use('/api', (req, res) => fail(res, 'Not found', 404));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`AI Study Companion running on http://localhost:${PORT}`));