// server.js - Backend completo para ClickMake
const express = require('express');
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const path = require('path');
const multer = require('multer');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'clickmake-secret-key-2025';

// Middleware
app.use(cors());
app.use(express.json({ limit: '10mb' }));
//app.use(express.static('public'));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Configuração do Multer para upload de imagens
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = path.join(__dirname, 'uploads');
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, uniqueSuffix + path.extname(file.originalname));
  }
});

const upload = multer({ 
  storage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('Apenas imagens são permitidas!'), false);
    }
  }
});

// Configuração do MySQL
const dbConfig = {
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || 'admin123',
  database: process.env.DB_NAME || 'tela_de_login'
};

// Pool de conexões
let pool;

async function initDatabase() {
  try {
    pool = mysql.createPool(dbConfig);
    
    // Criar banco de dados e tabelas se não existirem
    const connection = await pool.getConnection();
    
    // Criar tabela de usuários
    await connection.execute(`
      CREATE TABLE IF NOT EXISTS users (
        id VARCHAR(36) PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        email VARCHAR(255) UNIQUE NOT NULL,
        password VARCHAR(255) NOT NULL,
        city VARCHAR(100) DEFAULT 'Manacapuru',
        prefs JSON,
        photo VARCHAR(500),
        type ENUM('client', 'mua') DEFAULT 'client',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      )
    `);
    
    // Criar tabela de maquiadores (MUAs)
    await connection.execute(`
      CREATE TABLE IF NOT EXISTS muas (
        id VARCHAR(36) PRIMARY KEY,
        user_id VARCHAR(36),
        name VARCHAR(255) NOT NULL,
        city VARCHAR(100) NOT NULL,
        district VARCHAR(100),
        services JSON,
        price DECIMAL(10,2) DEFAULT 0,
        about TEXT,
        photo VARCHAR(500),
        portfolio JSON,
        certificates JSON,
        contacts JSON,
        rating DECIMAL(3,2) DEFAULT 0,
        review_count INT DEFAULT 0,
        is_active BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);
    
    // Criar tabela de favoritos
    await connection.execute(`
      CREATE TABLE IF NOT EXISTS favorites (
        id VARCHAR(36) PRIMARY KEY,
        user_id VARCHAR(36) NOT NULL,
        mua_id VARCHAR(36) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (mua_id) REFERENCES muas(id) ON DELETE CASCADE,
        UNIQUE KEY unique_favorite (user_id, mua_id)
      )
    `);
    
    // Criar tabela de reviews
    await connection.execute(`
      CREATE TABLE IF NOT EXISTS reviews (
        id VARCHAR(36) PRIMARY KEY,
        user_id VARCHAR(36) NOT NULL,
        mua_id VARCHAR(36) NOT NULL,
        rating INT NOT NULL CHECK (rating >= 1 AND rating <= 5),
        comment TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (mua_id) REFERENCES muas(id) ON DELETE CASCADE
      )
    `);
    
    connection.release();
    console.log('✅ Banco de dados inicializado com sucesso!');
  } catch (error) {
    console.error('❌ Erro ao inicializar banco de dados:', error);
  }
}

// Middleware de autenticação
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Token de acesso necessário' });
  }

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) {
      return res.status(403).json({ error: 'Token inválido' });
    }
    req.user = user;
    next();
  });
};

// Helper functions
const generateId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

// Rotas da API

// Autenticação
app.post('/api/auth/register', async (req, res) => {
  try {
    const { name, email, password, city, prefs, type = 'client' } = req.body;
    
    if (!name || !email || !password) {
      return res.status(400).json({ error: 'Nome, email e senha são obrigatórios' });
    }
    
    if (password.length < 6) {
      return res.status(400).json({ error: 'Senha deve ter pelo menos 6 caracteres' });
    }
    
    // Verificar se email já existe
    const [existingUsers] = await pool.execute(
      'SELECT id FROM users WHERE email = ?',
      [email]
    );
    
    if (existingUsers.length > 0) {
      return res.status(400).json({ error: 'Email já cadastrado' });
    }
    
    const hashedPassword = await bcrypt.hash(password, 10);
    const userId = generateId();
    
let prefsToStore;
try {
  prefsToStore = JSON.stringify(Array.isArray(prefs) ? prefs : [prefs]);
} catch {
  prefsToStore = '[]';
}

await pool.execute(
  'INSERT INTO users (id, name, email, password, city, prefs, type) VALUES (?, ?, ?, ?, ?, ?, ?)',
  [userId, name, email, hashedPassword, city || 'Manacapuru', prefsToStore, type]
);

    
    const token = jwt.sign({ id: userId, email, type }, JWT_SECRET, { expiresIn: '7d' });
    
    res.status(201).json({
      message: 'Usuário criado com sucesso',
      user: { 
        id: userId, 
        name, 
        email, 
        city: city || 'Manacapuru', 
        type,
        prefs: prefs || []
      },
      token
    });
  } catch (error) {
    console.error('Erro no registro:', error);
    res.status(500).json({ error: 'Erro interno do servidor' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password, type = 'client' } = req.body;
    
    if (!email || !password) {
      return res.status(400).json({ error: 'Email e senha são obrigatórios' });
    }
    
    const [users] = await pool.execute(
      'SELECT * FROM users WHERE email = ? AND type = ?',
      [email, type]
    );
    
    if (users.length === 0) {
      return res.status(401).json({ error: 'Credenciais inválidas' });
    }
    
    const user = users[0];
    const validPassword = await bcrypt.compare(password, user.password);
    
    if (!validPassword) {
      return res.status(401).json({ error: 'Credenciais inválidas' });
    }
    
    const token = jwt.sign({ id: user.id, email: user.email, type: user.type }, JWT_SECRET, { expiresIn: '7d' });
    
let prefs = [];
try {
  prefs = JSON.parse(user.prefs);
} catch {
  prefs = [user.prefs];
}

res.json({
  message: 'Login realizado com sucesso',
  user: {
    id: user.id,
    name: user.name,
    email: user.email,
    city: user.city,
    photo: user.photo,
    type: user.type,
    prefs
  },
  token
});
  } catch (error) {
    console.error('Erro no login:', error);
    res.status(500).json({ error: 'Erro interno do servidor' });
  }
});

// Rota para verificar token (nova)
app.get('/api/auth/me', authenticateToken, async (req, res) => {
  try {
    const [users] = await pool.execute(
      'SELECT id, name, email, city, photo, type, prefs FROM users WHERE id = ?',
      [req.user.id]
    );
    
    if (users.length === 0) {
      return res.status(404).json({ error: 'Usuário não encontrado' });
    }
    
    const user = users[0];
    res.json({ 
      user: {
        ...user,
        prefs: JSON.parse(user.prefs || '[]')
      }
    });
  } catch (error) {
    console.error('Erro ao buscar usuário:', error);
    res.status(500).json({ error: 'Erro interno do servidor' });
  }
});

// Rotas de MUAs
app.get('/api/muas', async (req, res) => {
  try {
    const { city, type, price, q, page = 1, limit = 6 } = req.query;
    let whereClause = 'WHERE m.is_active = TRUE';
    const params = [];
    
    if (city && city.trim()) {
      whereClause += ' AND (m.city LIKE ? OR m.district LIKE ?)';
      params.push(`%${city}%`, `%${city}%`);
    }
    
    if (type && type.trim()) {
      whereClause += ' AND JSON_CONTAINS(m.services, ?)';
      params.push(JSON.stringify(type));
    }
    
    if (q && q.trim()) {
      whereClause += ' AND (m.name LIKE ? OR m.about LIKE ? OR m.services LIKE ?)';
      params.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }
    
    const offset = (parseInt(page) - 1) * parseInt(limit);
    
    // Contar total
    const [countRows] = await pool.execute(
      `SELECT COUNT(*) as total FROM muas m ${whereClause}`,
      params
    );
    
    const total = countRows[0].total;
    const totalPages = Math.ceil(total / parseInt(limit));
    
    // Buscar MUAs
    let orderClause = 'ORDER BY m.rating DESC, m.review_count DESC';
    if (price) {
      switch(price) {
        case '1': whereClause += ' AND m.price <= 100'; break;
        case '2': whereClause += ' AND m.price BETWEEN 101 AND 150'; break;
        case '3': whereClause += ' AND m.price BETWEEN 151 AND 250'; break;
        case '4': whereClause += ' AND m.price > 250'; break;
      }
    }
    
const safeLimit = Math.max(1, parseInt(limit, 10) || 6);
const safeOffset = Math.max(0, parseInt(offset, 10) || 0);

const [muas] = await pool.execute(
  `SELECT m.*, u.email 
   FROM muas m 
   LEFT JOIN users u ON m.user_id = u.id 
   ${whereClause} 
   ${orderClause} 
   LIMIT ${safeLimit} OFFSET ${safeOffset}`,
  params
);

res.json({
  muas: muas.map(m => {
    let servicesSafe = [];
    let portfolioSafe = [];
    let certificatesSafe = [];
    let contactsSafe = {};

    try { servicesSafe = JSON.parse(m.services || '[]'); }
    catch { servicesSafe = m.services ? [m.services] : []; }

    try { portfolioSafe = JSON.parse(m.portfolio || '[]'); }
    catch { portfolioSafe = m.portfolio ? [m.portfolio] : []; }

    try { certificatesSafe = JSON.parse(m.certificates || '[]'); }
    catch { certificatesSafe = m.certificates ? [m.certificates] : []; }

    try { contactsSafe = JSON.parse(m.contacts || '{}'); }
    catch { contactsSafe = {}; }

    return {
      ...m,
      services: servicesSafe,
      portfolio: portfolioSafe,
      certificates: certificatesSafe,
      contacts: contactsSafe
    };
  }),
  pagination: {
    current: parseInt(page),
    total: totalPages,
    limit: parseInt(limit),
    totalItems: total
  }
});
  } catch (error) {
    console.error('Erro ao buscar MUAs:', error);
    res.status(500).json({ error: 'Erro interno do servidor' });
  }
});

app.get('/api/muas/:id', async (req, res) => {
  try {
    const { id } = req.params;
    
    const [muas] = await pool.execute(
      `SELECT m.*, u.email 
       FROM muas m 
       LEFT JOIN users u ON m.user_id = u.id 
       WHERE m.id = ? AND m.is_active = TRUE`,
      [id]
    );
    
    if (muas.length === 0) {
      return res.status(404).json({ error: 'Maquiador não encontrado' });
    }
    
    const mua = muas[0];
    
    // Buscar reviews
    const [reviews] = await pool.execute(
      `SELECT r.*, u.name as user_name 
       FROM reviews r 
       LEFT JOIN users u ON r.user_id = u.id 
       WHERE r.mua_id = ? 
       ORDER BY r.created_at DESC`,
      [id]
    );
    
let servicesSafe = [];
let portfolioSafe = [];
let certificatesSafe = [];
let contactsSafe = {};

try { servicesSafe = JSON.parse(mua.services || '[]'); }
catch { servicesSafe = mua.services ? [mua.services] : []; }

try { portfolioSafe = JSON.parse(mua.portfolio || '[]'); }
catch { portfolioSafe = mua.portfolio ? [mua.portfolio] : []; }

try { certificatesSafe = JSON.parse(mua.certificates || '[]'); }
catch { certificatesSafe = mua.certificates ? [mua.certificates] : []; }

try { contactsSafe = JSON.parse(mua.contacts || '{}'); }
catch { contactsSafe = {}; }

res.json({
  ...mua,
  services: servicesSafe,
  portfolio: portfolioSafe,
  certificates: certificatesSafe,
  contacts: contactsSafe,
  reviews: reviews || []
});
  } catch (error) {
    console.error('Erro ao buscar MUA:', error);
    res.status(500).json({ error: 'Erro interno do servidor' });
  }
});

app.post('/api/muas', authenticateToken, upload.fields([
  { name: 'photo', maxCount: 1 },
  { name: 'portfolio', maxCount: 6 },
  { name: 'certificates', maxCount: 6 }
]), async (req, res) => {
  try {
    const {
      name,
      city,
      district,
      services,
      price,
      about,
      contacts
    } = req.body;
    
    if (!name || !city) {
      return res.status(400).json({ error: 'Nome e cidade são obrigatórios' });
    }
    
    // Verificar se o usuário já tem um perfil MUA
    const [existingMuas] = await pool.execute(
      'SELECT id FROM muas WHERE user_id = ?',
      [req.user.id]
    );
    
    if (existingMuas.length > 0) {
      return res.status(400).json({ error: 'Você já possui um perfil de maquiador' });
    }
    
    const muaId = generateId();
    
    // Processar arquivos
    const photo = req.files.photo ? `/uploads/${req.files.photo[0].filename}` : null;
    
    const portfolio = req.files.portfolio 
      ? req.files.portfolio.map(file => `/uploads/${file.filename}`)
      : [];
    
    const certificates = req.files.certificates 
      ? req.files.certificates.map(file => `/uploads/${file.filename}`)
      : [];
    
    // Parse dos dados JSON
    const servicesArray = Array.isArray(services) ? services : (services ? JSON.parse(services) : []);
    const contactsObj = typeof contacts === 'string' ? JSON.parse(contacts) : (contacts || {});
    
    await pool.execute(
      `INSERT INTO muas (id, user_id, name, city, district, services, price, about, photo, portfolio, certificates, contacts) 
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        muaId,
        req.user.id,
        name,
        city,
        district || '',
        JSON.stringify(servicesArray),
        parseFloat(price) || 0,
        about || '',
        photo,
        JSON.stringify(portfolio),
        JSON.stringify(certificates),
        JSON.stringify(contactsObj)
      ]
    );
    
    res.status(201).json({
      message: 'Maquiador cadastrado com sucesso',
      mua: { id: muaId, name, city, price: parseFloat(price) || 0 }
    });
  } catch (error) {
    console.error('Erro ao cadastrar MUA:', error);
    res.status(500).json({ error: 'Erro interno do servidor' });
  }
});

// Favoritos
app.get('/api/favorites', authenticateToken, async (req, res) => {
  try {
    const [favorites] = await pool.execute(
      `SELECT m.* 
       FROM favorites f 
       JOIN muas m ON f.mua_id = m.id 
       WHERE f.user_id = ? AND m.is_active = TRUE 
       ORDER BY f.created_at DESC`,
      [req.user.id]
    );
    
    res.json(favorites.map(m => ({
      ...m,
      services: JSON.parse(m.services || '[]'),
      portfolio: JSON.parse(m.portfolio || '[]'),
      certificates: JSON.parse(m.certificates || '[]'),
      contacts: JSON.parse(m.contacts || '{}')
    })));
  } catch (error) {
    console.error('Erro ao buscar favoritos:', error);
    res.status(500).json({ error: 'Erro interno do servidor' });
  }
});

app.post('/api/favorites/:muaId', authenticateToken, async (req, res) => {
  try {
    const { muaId } = req.params;
    
    // Verificar se MUA existe
    const [muas] = await pool.execute('SELECT id FROM muas WHERE id = ? AND is_active = TRUE', [muaId]);
    if (muas.length === 0) {
      return res.status(404).json({ error: 'Maquiador não encontrado' });
    }
    
    // Verificar se já é favorito
    const [existing] = await pool.execute(
      'SELECT id FROM favorites WHERE user_id = ? AND mua_id = ?',
      [req.user.id, muaId]
    );
    
    if (existing.length > 0) {
      // Remover favorito
      await pool.execute('DELETE FROM favorites WHERE user_id = ? AND mua_id = ?', [req.user.id, muaId]);
      res.json({ message: 'Favorito removido', isFavorite: false });
    } else {
      // Adicionar favorito
      const favoriteId = generateId();
      await pool.execute(
        'INSERT INTO favorites (id, user_id, mua_id) VALUES (?, ?, ?)',
        [favoriteId, req.user.id, muaId]
      );
      res.json({ message: 'Adicionado aos favoritos', isFavorite: true });
    }
  } catch (error) {
    console.error('Erro ao gerenciar favorito:', error);
    res.status(500).json({ error: 'Erro interno do servidor' });
  }
});

// Reviews
app.post('/api/reviews', authenticateToken, async (req, res) => {
  try {
    const { muaId, rating, comment } = req.body;
    
    if (!muaId || !rating || rating < 1 || rating > 5) {
      return res.status(400).json({ error: 'MUA ID e rating (1-5) são obrigatórios' });
    }
    
    const reviewId = generateId();
    
    await pool.execute(
      'INSERT INTO reviews (id, user_id, mua_id, rating, comment) VALUES (?, ?, ?, ?, ?)',
      [reviewId, req.user.id, muaId, rating, comment || '']
    );
    
    // Atualizar rating do MUA
    const [avgResult] = await pool.execute(
      'SELECT AVG(rating) as avg_rating, COUNT(*) as count FROM reviews WHERE mua_id = ?',
      [muaId]
    );
    
    await pool.execute(
      'UPDATE muas SET rating = ?, review_count = ? WHERE id = ?',
      [parseFloat(avgResult[0].avg_rating || 0), avgResult[0].count, muaId]
    );
    
    res.status(201).json({ message: 'Review adicionado com sucesso' });
  } catch (error) {
    console.error('Erro ao adicionar review:', error);
    res.status(500).json({ error: 'Erro interno do servidor' });
  }
});

// Rota de upload separada (para o frontend que espera /api/upload)
app.post('/api/upload', authenticateToken, upload.array('files', 10), (req, res) => {
  try {
    const files = req.files.map(file => ({
      filename: file.filename,
      path: `/uploads/${file.filename}`,
      originalname: file.originalname,
      size: file.size
    }));
    
    res.json(files);
  } catch (error) {
    console.error('Erro no upload:', error);
    res.status(500).json({ error: 'Erro no upload de arquivos' });
  }
});

// Middleware de erro
app.use((error, req, res, next) => {
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'Arquivo muito grande. Máximo 5MB.' });
    }
  }
  console.error('Erro não tratado:', error);
  res.status(500).json({ error: 'Erro interno do servidor' });
});

// Inicializar servidor
async function startServer() {
  await initDatabase();
  
  app.listen(PORT, () => {
    console.log(`🚀 Servidor rodando na porta ${PORT}`);
    console.log(`📱 Acesse: http://localhost:${PORT}`);
    console.log(`🔗 API Base: http://localhost:${PORT}/api`);
  });
}

startServer().catch(console.error);