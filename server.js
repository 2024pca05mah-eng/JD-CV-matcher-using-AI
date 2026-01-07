const express = require('express');
const multer = require('multer');
const pdfParse = require('pdf-parse');
const cors = require('cors');
const path = require('path');
require('dotenv').config();

const OpenAI = require('openai');
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

const app = express();
const PORT = 3000;
/* ================= AI FUNCTIONS ================= */
async function extractSkillsWithAI(text) {
    try {
        const response = await openai.chat.completions.create({
            model: "gpt-3.5-turbo",  // Using GPT-3.5-turbo as GPT-5 is not available
            messages: [
                {
                    role: "system",
                    content: "You are an AI that extracts technical skills from resumes and job descriptions. Return only a comma-separated list of skills, nothing else."
                },
                {
                    role: "user",
                    content: `Extract skills as a comma-separated list from this text:\n\n${text}`
                }
            ],
            temperature: 0.3,
            max_tokens: 500
        });

        const skillsText = response.choices[0].message.content;
        return skillsText
            .toLowerCase()
            .split(',')
            .map(s => s.trim())
            .filter(s => s.length > 0);
    } catch (error) {
        console.error('Error in extractSkillsWithAI:', error);
        return []; // Return empty array if there's an error
    }
}

async function parseResumeWithAI(text) {
    try {
        const response = await openai.chat.completions.create({
            model: "gpt-3.5-turbo",  // Using GPT-3.5-turbo as GPT-5 is not available
            messages: [
                {
                    role: "system",
                    content: `You are an AI that parses resume information. 
                    Return a valid JSON object with the following structure:
                    {
                        "name": "Full Name",
                        "email": "email@example.com",
                        "phone": "+1234567890",
                        "location": "City, Country",
                        "skills": ["skill1", "skill2"],
                        "experience": [{
                            "title": "Job Title",
                            "company": "Company Name",
                            "duration": "Jan 2020 - Present",
                            "description": "Job description"
                        }],
                        "education": [{
                            "degree": "Degree Name",
                            "institution": "University Name",
                            "year": "Graduation Year"
                        }]
                    }`
                },
                {
                    role: "user",
                    content: `Extract the following information from this resume in valid JSON format. Only return the JSON object, no other text or markdown:\n\n${text}`
                }
            ],
            temperature: 0.3,
            max_tokens: 2000,
            response_format: { type: "json_object" }  // This ensures the response is valid JSON
        });

        const result = response.choices[0].message.content;
        // Clean the response to ensure it's valid JSON
        const cleanResult = result.replace(/```json|```/g, '').trim();
        return JSON.parse(cleanResult);
    } catch (error) {
        console.error('AI Parsing Error:', error);
        return {
            name: '',
            email: '',
            phone: '',
            location: '',
            skills: [],
            experience: [],
            education: []
        };
    }
}
/* ================= MIDDLEWARE ================= */
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(__dirname));

/* ================= MULTER ================= */
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 }
});

/* ================= SKILLS DATABASE ================= */
const skillsDB = [
    'javascript','python','java','react','node','express','mongodb','sql',
    'html','css','aws','docker','git','machine learning','ai','data science'
];

/* ================= LOCATIONS DATABASE ================= */
const locationsDB = [
    'chennai', 'mumbai', 'delhi', 'bangalore', 'hyderabad', 'pune',
    'kolkata', 'ahmedabad', 'coimbatore', 'kochi', 'new york', 'london',
    'san francisco', 'singapore', 'dubai', 'remote', 'hybrid', 'onsite',
    'tirunelveli', 'tenkasi', 'salem', 'madurai'
];

/* ================= HELPERS ================= */
const normalize = t =>
    t.toLowerCase().replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ');

function extractCandidateDetails(text) {
    // Extract email
    const emailMatch = text.match(/[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    
    // Extract phone number (supports various formats)
    const phoneMatch = text.match(/(\+?\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/);
    
    // Extract name (looks for common name patterns at the start of the document)
    let name = 'Not specified';
   const nameMatch = text.match(/^\s*([A-Z][A-Z\s]*[A-Z])\b/m) || text.match(/^[A-Z\s]{3,}$/m);
    if (nameMatch) {
    name = (nameMatch[1] || nameMatch[0]).trim();
    }
    // Extract location (looks for common location indicators)
    let location = 'Not specified';
    const locationMatch = text.match(/(?:lives? in|location:?|address:?|from:?|based in|residence:?)[\s:]*([^\n,]+(?:,[^\n,]+)*)/i);
    if (locationMatch && locationMatch[1]) {
        location = locationMatch[1].trim();
    } else {
        // Fallback: look for common city/country names
        const locationInText = locationsDB.find(loc => 
            new RegExp(`\\b${loc}\\b`, 'i').test(text)
        );
        if (locationInText) {
            location = locationInText;
        }
    }
    
    return {
        name: name,
        email: emailMatch ? emailMatch[0] : 'Not specified',
        phone: phoneMatch ? phoneMatch[0] : 'Not specified',
        location: location
    };
}

async function extractText(file) {
    if (path.extname(file.originalname).toLowerCase() === '.pdf') {
        return (await pdfParse(file.buffer)).text;
    }
    return file.buffer.toString('utf-8');
}

function extractSkills(text) {
    const n = normalize(text);
    return skillsDB.filter(s => n.includes(s));
}

function extractLocations(text) {
    const normalizedText = normalize(text);
    return locationsDB.filter(loc => 
        new RegExp(`\\b${loc}\\b`, 'i').test(normalizedText)
    );
}

function extractExperience(text) {
    const m = normalize(text).match(/(\d+)\s*(years?|yrs?)/g);
    if (!m) return 0;
    return Math.max(...m.map(v => parseInt(v)));
}

function scoreResume(resumeText, jdText) {
    // Extract skills from both resume and JD
    const rSkills = extractSkills(resumeText);
    const jSkills = extractSkills(jdText);
    
    // Extract locations
    const resumeLocations = extractLocations(resumeText);
    const jdLocations = extractLocations(jdText);
    
    // Calculate skill match
    const matched = rSkills.filter(s => jSkills.includes(s));
    const missing = jSkills.filter(s => !matched.includes(s));
    
    // Calculate location match
    const hasLocationMatch = jdLocations.length === 0 || 
                          jdLocations.some(jdLoc => 
                              resumeLocations.some(resumeLoc => 
                                  resumeLoc.includes(jdLoc) || jdLoc.includes(resumeLoc)
                              )
                          );

    // Calculate individual scores (0-100)
    const skillScore = jSkills.length > 0 
        ? Math.round((matched.length / jSkills.length) * 100)
        : 0;
    
    // Experience score based on years of experience
    const experienceScore = Math.min(100, extractExperience(resumeText) * 10);
    
    // Education score (simple check for degree)
    const hasDegree = /(bachelor|master|phd|b\.?sc|m\.?sc|b\.?tech|b\.?e|bca|mca|b\.?com|mba)/i.test(resumeText);
    const educationScore = hasDegree ? 100 : 30;
    
    // Location score
    const locationScore = jdLocations.length === 0 ? 100 : 
                        hasLocationMatch ? 100 : 0;

    // Calculate final score with weights
    const finalScore = Math.round(
        (skillScore * 0.5) + 
        (experienceScore * 0.25) + 
        (educationScore * 0.15) +
        (locationScore * 0.1)
    );

    return { 
        score: finalScore,
        skillScore,
        experienceScore,
        educationScore,
        locationScore,
        resumeLocations: resumeLocations.join(', ') || 'Not specified',
        jdLocations: jdLocations.join(', ') || 'Not specified',
        locationMatch: hasLocationMatch ? 'Match' : 'No Match',
        matched, 
        missing 
    };
}

/* ================= API ================= */
app.post('/match', upload.fields([
    { name: 'jd', maxCount: 1 },
    { name: 'resumes' }
]), async (req, res) => {
    try {
        if (!req.files.jd || !req.files.resumes || req.files.resumes.length === 0) {
            return res.status(400).json({
                success: false,
                error: 'JD and at least one resume file are required'
            });
        }

        // Process JD
        const jdText = await extractText(req.files.jd[0]);
        const normalizedJdText = normalize(jdText);
        let results = [];

        // Process each resume
        for (const file of req.files.resumes) {
            const resumeText = await extractText(file);
            const normalizedResumeText = normalize(resumeText);
            
            // Get scores and matches
            const result = scoreResume(normalizedResumeText, normalizedJdText);
            
            // Extract candidate details
            const candidateDetails = extractCandidateDetails(resumeText);

            // Add to results with all scores and candidate details
            results.push({
                resumeName: file.originalname,
                email: candidateDetails.email,
                phone: candidateDetails.phone,
                location: candidateDetails.location,
                matchPercent: result.score,
                skillScore: result.skillScore,
                experienceScore: result.experienceScore,
                educationScore: result.educationScore,
                locationScore: result.locationScore,
                resumeLocations: candidateDetails.location,
                jdLocations: result.jdLocations,
                locationMatch: result.locationMatch,
                matchedSkills: result.matched,
                missingSkills: result.missing
            });
        }

        // Sort by match percentage (highest first)
        results.sort((a, b) => b.matchPercent - a.matchPercent);

        res.json({
            success: true,
            topCandidate: results[0],
            results
        });

    } catch (err) {
        console.error('Matching error:', err);
        res.status(500).json({
            success: false,
            error: 'Matching failed: ' + (err.message || 'Unknown error')
        });
    }
});

/* ================= ROOT ================= */
app.get('/', (req, res) =>
    res.sendFile(path.join(__dirname, 'index.html'))
);

app.listen(PORT, () =>
    console.log(`🚀 Server running at http://localhost:${PORT}`)
);
