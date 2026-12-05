import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate } from 'k6/metrics';

const failureRate = new Rate('http_req_failed');

export const options = {
  stages: [
    { duration: '1m', target: 50 },   // Ramp up to 50 users
    { duration: '1m', target: 100 },  // Ramp to 100 users
    { duration: '2m', target: 250 },  // Ramp to 250 users
    { duration: '1m', target: 500 },  // Ramp to 500 users
    { duration: '10m', target: 500 }, // Hold at 500 users for 10 minutes
    { duration: '2m', target: 0 },    // Ramp down to 0
  ],
  thresholds: {
    'http_req_duration{page:dashboard}': ['p(95)<5000'],
    'http_req_duration{page:planner}': ['p(95)<5000'],
    'http_req_duration{page:courses}': ['p(95)<5000'],
    'http_req_duration{page:progress}': ['p(95)<5000'],
    'http_req_duration{page:planner_save}': ['p(95)<15000'],
    'http_req_failed': ['rate==0'],
  },
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const PASSWORD = __ENV.LOAD_TEST_PASSWORD;

if (!PASSWORD) {
  throw new Error('LOAD_TEST_PASSWORD environment variable is required');
}

// Each VU gets its own student account
function getStudentEmail() {
  const studentNum = (__VU % 500 + 1).toString().padStart(3, '0');
  return `loadtest-student-${studentNum}@example.test`;
}

function extractCsrfToken(htmlBody) {
  const match = htmlBody.match(/name="csrf[Tt]oken"\s+value="([^"]+)"/);
  return match ? match[1] : null;
}

function extractSessionCookie(response) {
  const cookies = response.cookies;
  for (const cookieName in cookies) {
    if (cookieName.includes('session') || cookieName.includes('auth')) {
      return cookies[cookieName];
    }
  }
  return null;
}

export default function () {
  const email = getStudentEmail();
  
  // Step 1: Get the sign-in page (to establish a session)
  let signInRes = http.get(`${BASE_URL}/sign-in`, {
    tags: { page: 'sign_in_page' },
  });
  
  failureRate.add(signInRes.status !== 200);
  
  if (signInRes.status !== 200) {
    console.error(`Sign-in page failed for ${email}: ${signInRes.status}`);
    return;
  }

  // Extract any initial cookies
  let cookieJar = {};
  if (signInRes.cookies) {
    for (const name in signInRes.cookies) {
      cookieJar[name] = signInRes.cookies[name][0].value;
    }
  }

  // Step 2: Call the sign-in API
  const signInPayload = JSON.stringify({
    email: email,
    password: PASSWORD,
    callbackURL: '/enter',
  });

  const signInApiRes = http.post(`${BASE_URL}/api/auth/sign-in/email`, signInPayload, {
    headers: {
      'Content-Type': 'application/json',
      'Cookie': Object.entries(cookieJar).map(([k, v]) => `${k}=${v}`).join('; '),
    },
    tags: { page: 'sign_in_api' },
  });

  failureRate.add(signInApiRes.status !== 200);

  if (signInApiRes.status !== 200) {
    console.error(`Sign-in API failed for ${email}: ${signInApiRes.status}`);
    return;
  }

  // Merge new cookies
  if (signInApiRes.cookies) {
    for (const name in signInApiRes.cookies) {
      cookieJar[name] = signInApiRes.cookies[name][0].value;
    }
  }

  const cookieHeader = Object.entries(cookieJar).map(([k, v]) => `${k}=${v}`).join('; ');

  if (!cookieHeader) {
    console.error(`No session cookies for ${email}`);
    return;
  }

  const headers = {
    'Cookie': cookieHeader,
  };

  // Think time
  sleep(1 + Math.random() * 2);

  // Step 2: Dashboard
  const dashboardRes = http.get(`${BASE_URL}/student`, {
    headers,
    tags: { page: 'dashboard' },
  });

  check(dashboardRes, {
    'dashboard loaded': (r) => r.status === 200,
  });
  failureRate.add(dashboardRes.status !== 200);

  sleep(1 + Math.random() * 2);

  // Step 3: Planner
  const plannerRes = http.get(`${BASE_URL}/student/planner`, {
    headers,
    tags: { page: 'planner' },
  });

  check(plannerRes, {
    'planner loaded': (r) => r.status === 200,
  });
  failureRate.add(plannerRes.status !== 200);

  sleep(1 + Math.random() * 2);

  // Step 4: Courses
  const coursesRes = http.get(`${BASE_URL}/student/courses`, {
    headers,
    tags: { page: 'courses' },
  });

  check(coursesRes, {
    'courses loaded': (r) => r.status === 200,
  });
  failureRate.add(coursesRes.status !== 200);

  sleep(1 + Math.random() * 2);

  // Step 5: Progress
  const progressRes = http.get(`${BASE_URL}/student/progress`, {
    headers,
    tags: { page: 'progress' },
  });

  check(progressRes, {
    'progress loaded': (r) => r.status === 200,
  });
  failureRate.add(progressRes.status !== 200);

  sleep(1 + Math.random() * 2);

  // Optional: Attempt a planner save (if feasible)
  // This is a simplified version - actual implementation may vary
  // We'll attempt to fetch planner data and simulate an add
  const plannerDataRes = http.get(`${BASE_URL}/api/planner/current`, {
    headers,
    tags: { page: 'planner_data' },
  });

  if (plannerDataRes.status === 200) {
    // Simulate adding/removing a course (placeholder)
    // In reality, we'd need to parse the response and make a valid mutation
    // For now, just measure the read operation
    sleep(1);
  }

  sleep(1 + Math.random() * 2);
}
