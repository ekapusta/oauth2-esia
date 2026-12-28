#!/usr/bin/env node
'use strict';

const puppeteer = require('puppeteer-core');

(async () => {
    const options = parseOptions();
    if (!options.mobileOrEmail && !options.password) {
        const credentials = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
        options.mobileOrEmail = credentials.mobileOrEmail;
        options.password = credentials.password;
    }
    const browser = await puppeteer.launch({
        headless : options.headless,
        args : [ '--start-maximized', '--no-sandbox'],
        executablePath: '/usr/bin/chromium'
    });

    try {
        await login(await browser.newPage(), options);
    } finally {
        await browser.close();
    }
})().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});

async function login(page, options) {
    await page.setViewport({width: 1920, height: 1080});
    await page.setRequestInterception(true);
    const callback = new Promise((resolve, reject) => {
        page.on('request', request => {
            if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
                const url = new URL(request.url());
                if (url.searchParams.has('error') || url.searchParams.has('error_description')) {
                    reject(authorizationError(url));
                    return request.abort();
                }
            }
            if (request.url().startsWith(options.redirectUrlPrefix)) {
                resolve(request.url());
                return request.abort();
            }
            return request.continue();
        });
    });

    const result = await Promise.race([callback, submitLogin(page, options)]);
    console.log(result);
}

function authorizationError(url) {
    const description = url.searchParams.get('error_description') || '';
    for (const key of ['code', 'client_secret', 'access_token', 'id_token', 'refresh_token']) {
        if (url.searchParams.has(key)) {
            url.searchParams.set(key, '[redacted]');
        }
    }
    url.hash = '';
    console.error('ESIA Location: ' + url.href);
    return new Error(description.match(/ESIA-[0-9]+/)?.[0] || 'OAuth authorization failed');
}

async function submitLogin(page, options) {
    if (options.post) {
        await page.setContent(generateForm(options.loginUrl, 'post'));
        await page.click('input[type=submit]');
    } else {
        await page.goto(options.loginUrl);
    }

    await waitForStep(page, '#login');
    await page.type('#login', options.mobileOrEmail);
    await page.type('#password', options.password);
    await page.click('button.plain-button_wide');
    await waitForStep(page, '#grantAuthorization');
    await page.click('#grantAuthorization');
    await waitForStep(page, null);
}

async function waitForStep(page, selector) {
    const status = await page.waitForFunction(selector => {
        const params = new URL(location.href).searchParams;
        if (params.has('error') || params.has('error_description')) {
            return location.href;
        }
        if (document.body?.innerText.includes('Неверный логин или пароль')) {
            return 'Invalid ESIA login or password';
        }
        return selector && document.querySelector(selector) ? 'ready' : false;
    }, {}, selector);
    const message = await status.jsonValue();
    if (message.startsWith('https://') || message.startsWith('http://')) {
        throw authorizationError(new URL(message));
    }
    if (message !== 'ready') {
        throw new Error(message);
    }
}

function generateForm(url, method) {
    const [action, parameters] = url.split('?')

    let inputs = parameters.split('&').map(function (encodedValue) {
        const [name, value] = encodedValue.split('=').map(decodeURIComponent);

        return `<input type="hidden" name="${name}" value="${value}" />`;
    }).join('\n            ');

    return `
        <form action="${action}" method="${method}">
            ${inputs}
            <input type="submit" />
        </form>
    `;
};

function parseOptions() {
    const args = require('command-line-args');
    const usage = require('command-line-usage');

    const optionDefinitions = [ {
        name : 'help',
        alias : 'h',
        type : Boolean,
        description : 'Display this usage guide.'
    }, {
        name : 'mobileOrEmail',
        alias : 'm',
        type : String,
        description : 'Mobile or email of user'
    }, {
        name : 'password',
        alias : 'p',
        type : String,
        description : 'Password of user'
    }, {
        name : 'loginUrl',
        type : String,
        description : 'Login URL'
    }, {
        name : 'redirectUrlPrefix',
        type : String,
        description : 'Redirect URL prefix to which ESIA redirects and which will be printed to STDOUT'
    }, {
        name: 'headless',
        defaultValue: false,
        type: Boolean,
        description : 'Should we start chrome in headless mode?'
    }, {
        name: 'post',
        defaultValue: false,
        type: Boolean,
        description : 'Should we use POST method for login URL?'
    }];
    const options = args(optionDefinitions);

    if (options.help) {
        const usageString = usage([
                {
                    header : 'Authentication bot',
                    content : 'Logs in to ESIA URL by provided login/password and dumps out redirection URL.'
                }, {
                    header : 'Options',
                    optionList : optionDefinitions
                } ]);
        console.error(usageString);
        process.exit(1);
    }

    return options;
};
