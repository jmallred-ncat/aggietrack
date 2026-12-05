import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate } from 'k6/metrics';

const failureRate = new Rate('http_req_failed');

export const options = {
  stages: [
    { duration: '1m', target: 2 },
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

// Store session per VU (k6 creates one instance per VU)
let cookieJar = null;
let clientIP = null;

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

    console.log(`[SIGN-IN] attempt ${attempt}: status=${signInRes.status}, ip=${getClientIP()}`);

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
      
      if (Object.keys(cookies).length === 0) {
        console.error('❌ No cookies received from sign-in');
        failureRate.add(true, { page: 'sign_in_api' });
        return null;
      }
      
      console.log(`✓ Sign-in successful for ${email}, cookies: ${Object.keys(cookies).join(', ')}`);
      failureRate.add(false, { page: 'sign_in_api' });
      return cookies;
    }

    if (signInRes.status === 429) {
      const retryAfter = signInRes.headers['Retry-After'] || '2';
      const waitTime = parseInt(retryAfter, 10) + Math.random(); // Add jitter
      console.log(`⚠️ Rate limited (429), waiting ${waitTime.toFixed(1)}s before retry ${attempt}/${retries}`);
      failureRate.add(true, { page: 'sign_in_api' });
      
      if (attempt < retries) {
        sleep(waitTime);
      }
    } else {
      console.error(`❌ Sign-in failed with status ${signInRes.status}`);
      failureRate.add(true, { page: 'sign_in_api' });
      
      if (attempt < retries) {
        sleep(1 + Math.random()); // Sleep 1-2s with jitter
      }
    }
  }
  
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
  
  console.log(`[${name.toUpperCase()}] status=${response.status}, ok=${isOk}`);
  
  if (!isOk) {
    console.error(`❌ ${name} failed: status=${response.status}, url=${response.url}`);
    failureRate.add(true, { page: name });
    
    // If redirected to sign-in, session expired
    if (response.url.includes('/sign-in')) {
      return { ok: false, sessionExpired: true };
    }
  } else {
    console.log(`✓ ${name} loaded successfully`);
    failureRate.add(false, { page: name });
  }
  
  return { ok: isOk, sessionExpired: false };
}

export default function () {
  const email = getStudentEmail();
  
  // Sign in once per VU (only if we don't have a session yet)
  if (!cookieJar) {
    console.log(`=== Initial sign-in for VU ${__VU}: ${email} ===`);
    cookieJar = signIn(email);
    
    if (!cookieJar) {
      console.error(`❌ Failed to sign in after retries, skipping iteration`);
      sleep(5); // Back off significantly on total failure
      return;
    }
    
    sleep(1);
  }
  
  // Test all four pages
  console.log(`=== Testing pages for ${email} (iteration ${__ITER}) ===`);
  
  const dashboardResult = testPage('dashboard', `${BASE_URL}/student`, cookieJar);
  if (dashboardResult.sessionExpired) {
    console.log('Session expired, re-authenticating...');
    cookieJar = signIn(email);
    if (!cookieJar) return;
  }
  sleep(1);
  
  const plannerResult = testPage('planner', `${BASE_URL}/student/planner`, cookieJar);
  if (plannerResult.sessionExpired) {
    cookieJar = signIn(email);
    if (!cookieJar) return;
  }
  sleep(1);
  
  const coursesResult = testPage('courses', `${BASE_URL}/student/courses`, cookieJar);
  if (coursesResult.sessionExpired) {
    cookieJar = signIn(email);
    if (!cookieJar) return;
  }
  sleep(1);
  
  const progressResult = testPage('progress', `${BASE_URL}/student/progress`, cookieJar);
  if (progressResult.sessionExpired) {
    cookieJar = signIn(email);
    if (!cookieJar) return;
  }
  
  console.log(`=== End iteration ${__ITER} for ${email} ===\n`);
  sleep(2);
}
