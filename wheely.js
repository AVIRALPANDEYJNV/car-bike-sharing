// wheely.js
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const bodyParser = require('body-parser');
const { Low, JSONFile } = require('lowdb');
const { nanoid } = require('nanoid');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(bodyParser.json());

const db = new Low(new JSONFile('db.json'));
db.data = db.data || { users: [], rides: [] };
async function initDB() { await db.read(); db.data ||= { users: [], rides: [] }; }
initDB();

const SECRET = 'wheely-supersecret';

function auth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Missing token' });
  jwt.verify(token, SECRET, (err, user) => {
    if (err) return res.status(401).json({ error: 'Invalid token' });
    req.user = user;
    next();
  });
}

// Frontend (all in one HTML file, served at /)
app.get('/', (req, res) => {
  res.send(`
<!DOCTYPE html>
<html>
<head>
<title>Wheely - Car Sharing Platform</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font-family:sans-serif;max-width:600px;margin:30px auto;}input,select,button{margin:3px 0;display:block;width:100%}nav button{width:auto;display:inline}.ride-card{border:1px solid #ddd;padding:10px;margin:10px 0;border-radius:8px}</style>
</head>
<body>
<h1>Wheely</h1>
<nav>
  <button onclick="show('register')">Register</button>
  <button onclick="show('login')">Login</button>
  <button onclick="show('offer')">Offer Ride</button>
  <button onclick="show('search')">Search Rides</button>
  <button onclick="logout()">Logout</button>
</nav>
<div id="main"></div>
<script>
let token='', user={};

function show(page) {
  if(page==='register') main.innerHTML=\`
  <h3>Register</h3>
  <form onsubmit="register();return false;">
    Username <input id="regu" required>
    Password <input type="password" id="regp" required>
    Gender <select id="regg"><option>male</option><option>female</option></select>
    <label><input type="checkbox" id="regd"> I am a driver</label>
    <button type="submit">Register</button>
  </form>\`;
  if(page==='login') main.innerHTML=\`
  <h3>Login</h3>
  <form onsubmit="login();return false;">
    Username <input id="logu" required>
    Password <input type="password" id="logp" required>
    <button type="submit">Login</button>
  </form>\`;
  if(page==='offer') {
    if(!token) { alert('Login as driver required'); return; }
    if(!user.isDriver) { alert('Register as a driver to offer rides.'); return; }
    main.innerHTML=\`
    <h3>Offer Ride</h3>
    <form onsubmit="offer();return false;">
      From <input id="from" required>
      To <input id="to" required>
      Date <input type="datetime-local" id="date" required>
      Total seats <input type="number" id="seats" min=1 value=4 required>
      Total cost <input type="number" id="cost" min=0 required>
      Co-passenger front seat: <select id="fpref"><option value="both">Both</option><option value="male">Male</option><option value="female">Female</option></select>
      <button type="submit">Offer Ride</button>
    </form>\`;
  }
  if(page==='search') main.innerHTML=\`
  <h3>Search Rides</h3>
  <form onsubmit="search();return false;">
    From <input id="sof">
    To <input id="sot">
    Front seat pref: <select id="spr"><option value="both">Both</option><option value="male">Male</option><option value="female">Female</option></select>
    <button type="submit">Search</button>
  </form>
  <div id="results"></div>\`;
}
async function register(){
  let body={username:regu.value,password:regp.value,gender:regg.value,isDriver:regd.checked};
  let r=await fetch('/api/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  let d=await r.json(); alert(d.message||d.error); if(d.message) show('login');
}
async function login(){
  let r=await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:logu.value,password:logp.value})});
  let d=await r.json();
  if(d.token){token=d.token;user=d.user;alert('Welcome, '+user.username);show('search');}else alert(d.error);
}
async function offer(){
  let body={
    from:from.value,to:to.value,date:date.value,
    seats:+seats.value, cost:+cost.value, fpref:fpref.value
  };
  let r=await fetch('/api/rides',{method:'POST',headers:{'Authorization':'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
  let d=await r.json();
  alert(d.message||d.error);
  if(d.message) show('offer');
}
async function search(){
  let params='?from='+(sof.value||'')+'&to='+(sot.value||'')+'&fpref='+(spr.value||'');
  let r=await fetch('/api/rides'+params);
  let dat=await r.json();
  if(!Array.isArray(dat)){results.innerHTML=dat.error;return;}
  results.innerHTML=dat.map((ride,i)=>\`
    <div class="ride-card">
      <b>\${ride.from} → \${ride.to}</b><br>
      When: \${new Date(ride.date).toLocaleString()}<br>
      Driver: \${ride.driver.username} (\${ride.driver.gender}) 
      | Rating: \${ride.driver.rating.toFixed(1)}
      <br>Seats: \${ride.seats - ride.passengers.length} left, ₹\${ride.cost} total
      <br>Front seat: \${ride.fpref}
      <br><button onclick="book('\${ride.id}','front')">Book Front</button>
      <button onclick="book('\${ride.id}','rear')">Book Rear</button>
    </div>
  \`).join('');
}
async function book(rideId,seat){
  if(!token){ alert('Login required'); return;}
  let r=await fetch('/api/book',{method:'POST',headers:{'Authorization':'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({rideId, seat})});
  let d=await r.json(); alert(d.message||d.error);
}
function logout(){token='';user={};alert('Logged out');}
show('search');
</script>
</body>
</html>
`);
});

// User registration
app.post('/api/register', async (req, res) => {
  await db.read();
  const { username, password, gender, isDriver } = req.body;
  if (db.data.users.find(u => u.username === username)) return res.json({ error: "Username exists" });
  const hash = await bcrypt.hash(password, 10);
  db.data.users.push({ id: nanoid(), username, password: hash, gender, isDriver, rating: 5.0, ratings: 1 });
  await db.write();
  res.json({ message: "Registration successful. Please login." });
});

// Login
app.post('/api/login', async (req, res) => {
  await db.read();
  const { username, password } = req.body;
  const user = db.data.users.find(u => u.username === username);
  if (!user || !(await bcrypt.compare(password, user.password))) return res.json({ error: "Invalid login" });
  const token = jwt.sign({ id: user.id }, SECRET, { expiresIn: '7d' });
  res.json({ token, user: { id: user.id, username: user.username, gender: user.gender, isDriver: user.isDriver } });
});

// Create ride (driver only)
app.post('/api/rides', auth, async (req, res) => {
  await db.read();
  let user = db.data.users.find(u => u.id === req.user.id);
  if (!user || !user.isDriver) return res.json({ error: "Only drivers can offer rides." });
  let { from, to, date, seats, cost, fpref } = req.body;
  let ride = { id: nanoid(), from, to, date, seats, cost, fpref, driver: user.id, passengers: [] };
  db.data.rides.push(ride); await db.write();
  res.json({ message: "Ride created!" });
});

// Search rides (all users)
app.get('/api/rides', async (req, res) => {
  await db.read();
  let { from, to, fpref } = req.query;
  let rides = db.data.rides.filter(r =>
    (!from || r.from.toLowerCase().includes(from.toLowerCase())) &&
    (!to || r.to.toLowerCase().includes(to.toLowerCase())) &&
    (r.seats > r.passengers.length)
  );
  // Prioritize by driver rating
  rides.sort((a, b) => {
    let ua = db.data.users.find(u => u.id === a.driver)?.rating || 0;
    let ub = db.data.users.find(u => u.id === b.driver)?.rating || 0;
    return ub - ua;
  });
  if (fpref && fpref !== 'both') rides = rides.filter(r => r.fpref === 'both' || r.fpref === fpref);
  // Populate driver info
  res.json(rides.map(r => {
    let drv = db.data.users.find(u => u.id === r.driver) || {};
    return { ...r, driver: { username: drv.username, gender: drv.gender || '', rating: drv.rating || 0 }, passengers: r.passengers || [] };
  }));
});

// Book ride
app.post('/api/book', auth, async (req, res) => {
  await db.read();
  const { rideId, seat } = req.body;
  const user = db.data.users.find(u => u.id === req.user.id);
  let ride = db.data.rides.find(r => r.id === rideId);
  if (!ride) return res.json({ error: "Ride not found" });
  if (ride.passengers.length >= ride.seats) return res.json({ error: "No seats available" });
  let driver = db.data.users.find(u => u.id === ride.driver);
  if (seat === 'front' && driver.gender === 'male' && user.gender !== 'male')
    return res.json({ error: "Front seat only for males with a male driver." });
  ride.passengers.push({ id: user.id, username: user.username, seat });
  await db.write();
  res.json({ message: "Booked!" });
});

app.listen(3000, () => console.log('Wheely running at http://localhost:3000'));

