const express = require('express');
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const multer = require('multer'); // NEW: File upload tool
const app = express();

app.set('view engine', 'ejs');
   app.use('/uploads', express.static('uploads'));
app.use(express.urlencoded({ extended: true }));

// NEW: Setup Multer to save files in the 'uploads' folder
const storage = multer.diskStorage({
    destination: function (req, file, cb) { cb(null, 'uploads/') },
    filename: function (req, file, cb) { cb(null, Date.now() + '-' + file.originalname) }
});
const upload = multer({ storage: storage });

let db;
const dbFile = path.join(__dirname, 'database.sqlite');

async function setupDatabase() {
    const SQL = await initSqlJs();
    
    if (fs.existsSync(dbFile)) {
        const filebuffer = fs.readFileSync(dbFile);
        db = new SQL.Database(filebuffer);
    } else {
        db = new SQL.Database();
    }

    db.run("CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT, password TEXT, role TEXT, name TEXT)");
    db.run("CREATE TABLE IF NOT EXISTS buildings (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT)");
    db.run("CREATE TABLE IF NOT EXISTS units (id INTEGER PRIMARY KEY AUTOINCREMENT, building_id INTEGER, num TEXT)");
    db.run("CREATE TABLE IF NOT EXISTS contractors (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT)");
    db.run("CREATE TABLE IF NOT EXISTS technicians (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, specialty TEXT)");
    
    // NEW: Added completion_photos column!
    db.run("CREATE TABLE IF NOT EXISTS tickets (id INTEGER PRIMARY KEY AUTOINCREMENT, building_id INTEGER, unit_id INTEGER, category TEXT, description TEXT, status TEXT, contractor_id INTEGER, contractor_name TEXT, technician_id INTEGER, technician_name TEXT, inspection_notes TEXT, labor_cost REAL, parts_cost REAL, quote_details TEXT, commission_percentage REAL, contractor_notes TEXT, completion_photos TEXT)");

    const userCount = db.exec("SELECT COUNT(*) FROM users")[0].values[0][0];
    if (userCount === 0) {
        db.run("INSERT INTO users (email, password, role, name) VALUES ('tenant@example.com', 'password123', 'tenant', 'John Tenant')");
        db.run("INSERT INTO users (email, password, role, name) VALUES ('landlord@example.com', 'password123', 'landlord', 'Mr. Landlord')");
        db.run("INSERT INTO users (email, password, role, name) VALUES ('contractor@example.com', 'password123', 'contractor', 'ABC Contractors')");
        db.run("INSERT INTO users (email, password, role, name) VALUES ('tech1@example.com', 'password123', 'technician', 'Mike Technician')");
        
        db.run("INSERT INTO buildings (name) VALUES ('Sunshine Apartments')");
        db.run("INSERT INTO buildings (name) VALUES ('Ocean View Condos')");
        db.run("INSERT INTO units (building_id, num) VALUES (1, '1A')");
        db.run("INSERT INTO units (building_id, num) VALUES (1, '1B')");
        db.run("INSERT INTO units (building_id, num) VALUES (2, '2A')");
        db.run("INSERT INTO units (building_id, num) VALUES (2, '2B')");
        db.run("INSERT INTO contractors (name) VALUES ('ABC Plumbing & Repair')");
        db.run("INSERT INTO contractors (name) VALUES ('Quick Fix Electrical')");
        db.run("INSERT INTO contractors (name) VALUES ('Pro HVAC Solutions')");
        db.run("INSERT INTO technicians (name, specialty) VALUES ('Mike Smith', 'Plumbing')");
        db.run("INSERT INTO technicians (name, specialty) VALUES ('Sarah Jones', 'Electrical')");
        db.run("INSERT INTO technicians (name, specialty) VALUES ('David Lee', 'HVAC')");
        
        saveDB();
    }
}

function saveDB() {
    const data = db.export();
    const buffer = Buffer.from(data);
    fs.writeFileSync(dbFile, buffer);
}

function getAll(query) {
    const stmt = db.prepare(query);
    const results = [];
    while (stmt.step()) { results.push(stmt.getAsObject()); }
    stmt.free();
    return results;
}

function getOne(query, params = []) {
    const stmt = db.prepare(query);
    if (params.length) stmt.bind(params);
    let result = null;
    if (stmt.step()) { result = stmt.getAsObject(); }
    stmt.free();
    return result;
}

function run(query, params = []) {
    db.run(query, params);
    saveDB();
}

async function startServer() {
    await setupDatabase();

    app.get('/', (req, res) => { res.redirect('/login'); });
    app.get('/login', (req, res) => { res.render('login'); });

    app.post('/login', (req, res) => {
        const { email, password } = req.body;
        const user = getOne("SELECT * FROM users WHERE email = ? AND password = ?", [email, password]);
        if (user) {
            res.redirect('/dashboard?role=' + user.role);
        } else {
            res.send('<h1>❌ Invalid credentials! <a href="/login">Try again</a></h1>');
        }
    });

    app.get('/dashboard', (req, res) => {
        const role = req.query.role;
        const tickets = getAll("SELECT * FROM tickets");
        if (role === 'tenant') res.render('index', { tickets });
        else if (role === 'landlord') res.render('landlord-dashboard', { tickets });
        else if (role === 'contractor') res.render('contractor-dashboard', { tickets });
        else if (role === 'technician') res.render('technician-dashboard', { tickets });
        else res.send('<h1>Welcome! Role: ' + role + '</h1><a href="/login">Logout</a>');
    });

    app.get('/new-ticket', (req, res) => { 
        const buildings = getAll("SELECT * FROM buildings");
        const allUnits = getAll("SELECT * FROM units");
        const units = {};
        allUnits.forEach(u => { if (!units[u.building_id]) units[u.building_id] = []; units[u.building_id].push({ id: u.id, num: u.num }); });
        res.render('new-ticket', { buildings, units, categories: ['Plumbing', 'Electrical', 'HVAC', 'General'] }); 
    });

    app.post('/create-ticket', (req, res) => {
        run(`INSERT INTO tickets (building_id, unit_id, category, description, status) VALUES (?, ?, ?, ?, 'PENDING')`, [req.body.buildingId, req.body.unitId, req.body.category, req.body.description]);
        res.redirect('/dashboard?role=tenant'); 
    });

    app.get('/landlord/ticket/:id', (req, res) => {
        const ticket = getOne("SELECT * FROM tickets WHERE id = ?", [req.params.id]);
        res.render('landlord-view-ticket', { ticket, contractors: getAll("SELECT * FROM contractors") });
    });
    app.post('/landlord/ticket/:id/send', (req, res) => {
        const contractor = getOne("SELECT * FROM contractors WHERE id = ?", [req.body.contractorId]);
        run(`UPDATE tickets SET status = 'SENT_TO_CONTRACTOR', contractor_id = ?, contractor_name = ? WHERE id = ?`, [req.body.contractorId, contractor.name, req.params.id]);
        res.redirect('/dashboard?role=landlord');
    });
    // NEW: Landlord requests tenant confirmation
    app.post('/landlord/ticket/:id/request-confirmation', (req, res) => {
        run(`UPDATE tickets SET status = 'PENDING_CONFIRMATION' WHERE id = ?`, [req.params.id]);
        res.redirect('/dashboard?role=landlord');
    });
    app.get('/contractor/ticket/:id', (req, res) => {
        const ticket = getOne("SELECT * FROM tickets WHERE id = ?", [req.params.id]);
        res.render('contractor-view-ticket', { ticket, technicians: getAll("SELECT * FROM technicians") });
    });
    app.post('/contractor/ticket/:id/assign', (req, res) => {
        const technician = getOne("SELECT * FROM technicians WHERE id = ?", [req.body.technicianId]);
        run(`UPDATE tickets SET status = 'INSPECTION', technician_id = ?, technician_name = ?, inspection_notes = ? WHERE id = ?`, [req.body.technicianId, technician.name, req.body.inspectionNotes, req.params.id]);
        res.redirect('/dashboard?role=contractor');
    });
    app.post('/contractor/ticket/:id/send-quote', (req, res) => {
        run(`UPDATE tickets SET status = 'QUOTE_SENT', commission_percentage = ?, contractor_notes = ? WHERE id = ?`, [req.body.commissionPercentage, req.body.contractorNotes, req.params.id]);
        res.redirect('/dashboard?role=contractor');
    });
    app.post('/contractor/ticket/:id/notify', (req, res) => {
        run(`UPDATE tickets SET status = 'ASSIGNED' WHERE id = ?`, [req.params.id]);
        res.redirect('/dashboard?role=contractor');
    });

    // NEW: Technician Routes
    app.get('/technician/ticket/:id', (req, res) => {
        const ticket = getOne("SELECT * FROM tickets WHERE id = ?", [req.params.id]);
        res.render('technician-view-ticket', { ticket });
    });
    app.post('/technician/ticket/:id/quote', (req, res) => {
        run(`UPDATE tickets SET status = 'QUOTE_CREATED', labor_cost = ?, parts_cost = ?, quote_details = ? WHERE id = ?`, [req.body.laborCost, req.body.partsCost, req.body.quoteDetails, req.params.id]);
        res.redirect('/dashboard?role=technician');
    });
    
    // NEW: Technician Completes Work & Uploads Photos
    app.post('/technician/ticket/:id/complete', upload.array('photos'), (req, res) => {
        const ticketId = parseInt(req.params.id);
        // Save the filenames to the database
        const photoNames = req.files.map(file => file.filename).join(', ');
        
        run(`UPDATE tickets SET status = 'COMPLETED', completion_photos = ? WHERE id = ?`, [photoNames, ticketId]);
        res.redirect('/dashboard?role=technician');
    });


    // NEW: Contractor confirms work and sends to landlord
    app.post('/contractor/ticket/:id/confirm', (req, res) => {
        run(`UPDATE tickets SET status = 'REVIEW' WHERE id = ?`, [req.params.id]);
        res.redirect('/dashboard?role=contractor');
    });

    app.listen(3000, () => {
        console.log('✅ SUCCESS! Open your browser and go to: http://localhost:3000');
    });
}

startServer();