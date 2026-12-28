<?php

namespace Ekapusta\OAuth2Esia\Tests;

use Psr\Log\LoggerAwareTrait;
use Psr\Log\NullLogger;

/**
 * Logs in to ESIA URL by provided login/password and dumps out redirection URL.
 */
class AuthenticationBot
{
    use LoggerAwareTrait;

    private $toolRoot;
    private $mobileOrEmail;
    private $password;
    private $headless;
    private $post;
    private $lastError;

    public function getLastError()
    {
        return $this->lastError;
    }

    public function __construct($mobileOrEmail, $password, $headless = true, $post = false)
    {
        $this->toolRoot = __DIR__.'/AuthenticationBot';
        $this->mobileOrEmail = $mobileOrEmail;
        $this->password = $password;
        $this->headless = $headless;
        $this->post = $post;

        $this->setLogger(new NullLogger());
    }

    /**
     * Login to provided URL.
     *
     * @return string redirected URL, which contains state and code
     */
    public function login($url, $redirectUrlPrefix)
    {
        $this->installIfNeeded();

        $command = sprintf(
            '%s --loginUrl %s --redirectUrlPrefix %s %s %s',
            $this->toolRoot.'/authentication-bot.js',
            escapeshellarg($url),
            escapeshellarg($redirectUrlPrefix),
            $this->headless ? '--headless' : '',
            $this->post ? '--post' : ''
        );

        $this->lastError = null;

        $pipes = [];
        $process = proc_open($command, [
            ['pipe', 'r'], // stdin
            ['pipe', 'w'], // stdout
            ['pipe', 'w'], // stderr
        ], $pipes);

        fwrite($pipes[0], json_encode(['mobileOrEmail' => $this->mobileOrEmail, 'password' => $this->password]));
        fclose($pipes[0]);

        while (false !== ($line = fgets($pipes[2], 4096))) { // read from stderr and translate to logs
            if (preg_match('/^(ESIA-\d+|Invalid ESIA login or password|OAuth authorization failed)$/', trim($line))) {
                $this->lastError = trim($line);
            }
            $this->logger->debug($line);
        }

        $response = '';
        while (false !== ($line = fgets($pipes[1], 4096))) { // read from stdout for return
            $response .= $line;
        }

        fclose($pipes[1]);
        fclose($pipes[2]);
        if (is_resource($process)) {
            $code = proc_close($process);
            $this->logger->debug("Code: $code\n");
        }

        return trim($response);
    }

    private function installIfNeeded()
    {
        if (is_dir($this->toolRoot.'/node_modules/puppeteer-core')) {
            return;
        }
        $this->logger->debug('Installing tool dependencies');
        shell_exec('cd '.$this->toolRoot.' && npm install');
    }
}
