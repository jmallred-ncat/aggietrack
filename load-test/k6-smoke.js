import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate } from 'k6/metrics';

const failureRate = new Rate('http_req_failed');

export const options = {
  stages: [
    { duration: '1m', target: 2 },  // Just 2 users for 1 minute
  ],
  thresholds: {
    'http_req_failed': ['rate==0'],
  },
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const PASSWORD = __ENV.LOAD_TEST_PASSWORD;

if (!PASSWORD) {
  throw new Error('LOAD_TEST_PASSWORD environment variable is required');
}

function getStudentEmail() {
  const studentNum = (__VU % 500 + 1).toString().padStart(3, '0');
  return `loadtest-student-${studentNum}@example.test`;
}

function logDetail(label, response) {
  const bodyPreview = response.body ? String(response.body).substring(0, 300).replace(/\s+/g, ' ') : '(empty)';
  // Only log cookie NAMES, never values (security)
  const cookieNames = response.cookies ? Object.keys(response.cookies).join(', ') : '(none)';
  console.log(`[${label}]`);
  console.log(`  Status: ${response.status}`);
  console.log(`  URL: ${response.url}`);
  console.log(`  Cookie names: ${cookieNames}`);
  console.log(`  Body: ${bodyPreview}`);
  console.log('');
}

export default function () {
  const email = getStudentEmail();
  console.log(`=== Starting iteration for ${email} ===`);
  
  // Step 1: Sign-in API call (better-auth uses JSON API, not form posts)
  const signInPayload = JSON.stringify({
    email: email,
    password: PASSWORD,
  });

  console.log(`Attempting sign-in for ${email}`);
  const signInRes = http.post(`${BASE_URL}/api/auth/sign-in/email`, signInPayload, {
    headers: {
      'Content-Type': 'application/json',
      'Origin': BASE_URL, // Required by better-auth for CORS
    },
    redirects: 0,
  });

  logDetail('SIGN-IN API', signInRes);
  
  if (signInRes.status !== 200) {
    console.error(`❌ Sign-in failed with status ${signInRes.status}`);
    failureRate.add(true);
    return;
  }

  // Extract ALL cookies from sign-in response
  const cookies = {};
  if (signInRes.cookies) {
    for (const name in signInRes.cookies) {
      const cookieValues = signInRes.cookies[name];
      if (cookieValues && cookieValues.length > 0) {
        cookies[name] = cookieValues[0].value;
      }
    }
  }
  
  console.log(`✓ Sign-in successful, cookies: ${Object.keys(cookies).join(', ')}`);
  
  if (Object.keys(cookies).length === 0) {
    console.error('❌ No cookies received from sign-in!');
    failureRate.add(true);
    return;
  }

  const cookieHeader = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  
  sleep(1);

  // Step 2: Test Dashboard
  console.log('Testing dashboard...');
  const dashboardRes = http.get(`${BASE_URL}/student`, {
    headers: {
      'Cookie': cookieHeader,
    },
    redirects: 5,
    tags: { page: 'dashboard' },
  });

  logDetail('DASHBOARD', dashboardRes);
  
  const dashboardOk = dashboardRes.status === 200 && !dashboardRes.url.includes('/sign-in');
  if (!dashboardOk) {
    console.error(`❌ Dashboard failed: status=${dashboardRes.status}, final_url=${dashboardRes.url}`);
    failureRate.add(true);
  } else {
    console.log('✓ Dashboard loaded successfully');
    failureRate.add(false);
  }

  sleep(1);

  // Step 3: Test Planner
  console.log('Testing planner...');
  const plannerRes = http.get(`${BASE_URL}/student/planner`, {
    headers: {
      'Cookie': cookieHeader,
    },
    redirects: 5,
    tags: { page: 'planner' },
  });

  logDetail('PLANNER', plannerRes);
  
  const plannerOk = plannerRes.status === 200 && !plannerRes.url.includes('/sign-in');
  if (!plannerOk) {
    console.error(`❌ Planner failed: status=${plannerRes.status}, final_url=${plannerRes.url}`);
    failureRate.add(true);
  } else {
    console.log('✓ Planner loaded successfully');
    failureRate.add(false);
  }

  sleep(1);

  // Step 4: Test Courses
  console.log('Testing courses...');
  const coursesRes = http.get(`${BASE_URL}/student/courses`, {
    headers: {
      'Cookie': cookieHeader,
    },
    redirects: 5,
    tags: { page: 'courses' },
  });

  logDetail('COURSES', coursesRes);
  
  const coursesOk = coursesRes.status === 200 && !coursesRes.url.includes('/sign-in');
  if (!coursesOk) {
    console.error(`❌ Courses failed: status=${coursesRes.status}, final_url=${coursesRes.url}`);
    failureRate.add(true);
  } else {
    console.log('✓ Courses loaded successfully');
    failureRate.add(false);
  }

  sleep(1);

  // Step 5: Test Progress
  console.log('Testing progress...');
  const progressRes = http.get(`${BASE_URL}/student/progress`, {
    headers: {
      'Cookie': cookieHeader,
    },
    redirects: 5,
    tags: { page: 'progress' },
  });

  logDetail('PROGRESS', progressRes);
  
  const progressOk = progressRes.status === 200 && !progressRes.url.includes('/sign-in');
  if (!progressOk) {
    console.error(`❌ Progress failed: status=${progressRes.status}, final_url=${progressRes.url}`);
    failureRate.add(true);
  } else {
    console.log('✓ Progress loaded successfully');
    failureRate.add(false);
  }

  console.log(`=== End iteration for ${email} ===\n`);
  
  sleep(2);
}
