import http from 'k6/http';
import { sleep } from 'k6';

export const options = {
  stages: [
    // Smoke stage
    { duration: '1m', target: 5 },
    
    // Ramp up to 500 VUs
    { duration: '2m', target: 50 },
    { duration: '2m', target: 100 },
    { duration: '2m', target: 250 },
    { duration: '2m', target: 500 },
    
    // Hold at 500 VUs
    { duration: '10m', target: 500 },
    
    // Ramp down
    { duration: '1m', target: 0 },
  ],
  thresholds: {
    'http_req_failed': ['rate==0'],
    'http_req_duration{page:dashboard}': ['p(95)<5000'],
    'http_req_duration{page:planner}': ['p(95)<5000'],
    'http_req_duration{page:courses}': ['p(95)<5000'],
    'http_req_duration{page:progress}': ['p(95)<5000'],
  },
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const PASSWORD = __ENV.LOAD_TEST_PASSWORD;

if (!PASSWORD) {
  throw new Error('LOAD_TEST_PASSWORD environment variable is required');
}

// Store session per VU
let cookieJar = null;
let clientIP = null;
let failedSignIns = 0;

function getStudentEmail() {
  const studentNum = (__VU % 500 + 1).toString().padStart(3, '0');
  return `loadtest-student-${studentNum}@example.test`;
}

function getClientIP() {
  if (!clientIP) {
    // Generate unique IP per VU: 10.0.x.y where x.y = VU number
    const vu = __VU;
    const x = Math.floor(vu / 256);
    const y = vu % 256;
    clientIP = `10.0.${x}.${y}`;
  }
  return clientIP;
}

function signIn(email, retries = 3) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    const signInPayload = JSON.stringify({
      email: email,
      password: PASSWORD,
    });

    const signInRes = http.post(`${BASE_URL}/api/auth/sign-in/email`, signInPayload, {
      headers: {
        'Content-Type': 'application/json',
        'Origin': BASE_URL,
        'X-Forwarded-For': getClientIP(),
      },
      redirects: 0,
      tags: { page: 'sign_in_api' },
    });

    if (signInRes.status === 200) {
      // Extract cookies
      const cookies = {};
      if (signInRes.cookies) {
        for (const name in signInRes.cookies) {
          const cookieValues = signInRes.cookies[name];
          if (cookieValues && cookieValues.length > 0) {
            cookies[name] = cookieValues[0].value;
          }
        }
      }
      
      if (Object.keys(cookies).length > 0) {
        failedSignIns = 0; // Reset failure counter on success
        return cookies;
      }
      
      // No cookies but 200 response - weird, but treat as failure
      if (attempt < retries) {
        sleep(1 + Math.random());
      }
    } else if (signInRes.status === 429) {
      // Rate limited - back off with Retry-After or default
      const retryAfter = signInRes.headers['Retry-After'] || '2';
      const waitTime = parseInt(retryAfter, 10) + Math.random();
      
      if (attempt < retries) {
        sleep(waitTime);
      }
    } else {
      // Other error - sleep with jitter before retry
      if (attempt < retries) {
        sleep(1 + Math.random());
      }
    }
  }
  
  failedSignIns++;
  return null;
}

function testPage(name, url, cookies) {
  const cookieHeader = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  
  const response = http.get(url, {
    headers: {
      'Cookie': cookieHeader,
      'X-Forwarded-For': getClientIP(),
    },
    redirects: 5,
    tags: { page: name },
  });

  const isOk = response.status === 200 && !response.url.includes('/sign-in');
  
  // Session expired if redirected to sign-in
  if (response.url.includes('/sign-in')) {
    return { ok: false, sessionExpired: true };
  }
  
  return { ok: isOk, sessionExpired: false };
}

export default function () {
  const email = getStudentEmail();
  
  // Sign in once per VU on first iteration
  if (!cookieJar) {
    cookieJar = signIn(email);
    
    if (!cookieJar) {
      // Failed to sign in - back off significantly
      sleep(5 + Math.random() * 5);
      return;
    }
    
    sleep(0.5);
  }
  
  // If we've had too many consecutive sign-in failures, back off
  if (failedSignIns > 3) {
    sleep(10);
    failedSignIns = 0;
    return;
  }
  
  // Test all four pages in sequence
  const dashboardResult = testPage('dashboard', `${BASE_URL}/student`, cookieJar);
  if (dashboardResult.sessionExpired) {
    cookieJar = signIn(email);
    if (!cookieJar) return;
  }
  sleep(0.5);
  
  const plannerResult = testPage('planner', `${BASE_URL}/student/planner`, cookieJar);
  if (plannerResult.sessionExpired) {
    cookieJar = signIn(email);
    if (!cookieJar) return;
  }
  sleep(0.5);
  
  const coursesResult = testPage('courses', `${BASE_URL}/student/courses`, cookieJar);
  if (coursesResult.sessionExpired) {
    cookieJar = signIn(email);
    if (!cookieJar) return;
  }
  sleep(0.5);
  
  const progressResult = testPage('progress', `${BASE_URL}/student/progress`, cookieJar);
  if (progressResult.sessionExpired) {
    cookieJar = signIn(email);
    if (!cookieJar) return;
  }
  
  // Sleep between iterations
  sleep(1);
}
// Iteration 2: connection pool fix
