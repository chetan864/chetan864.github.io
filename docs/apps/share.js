// Adds "Copy link" and, on phones, "Share" to each share block. Without this file the code and the link still work.
document.querySelectorAll('.qr-share').forEach(function (s) {
  var row = s.querySelector('.qr-do'), url = s.dataset.url, name = s.dataset.name;
  function add(text, run) {
    var b = document.createElement('button');
    b.type = 'button'; b.textContent = text; b.addEventListener('click', function () { run(b); });
    row.insertBefore(b, row.firstChild);
  }
  if (navigator.clipboard) add('Copy link', function (b) {
    navigator.clipboard.writeText(url).then(function () { b.textContent = 'Link copied'; }, function () { b.textContent = 'Copy failed. Copy the link above'; });
    setTimeout(function () { b.textContent = 'Copy link'; }, 2500);
  });
  if (navigator.share) add('Share', function () { navigator.share({ title: name, text: s.dataset.text, url: url }).catch(function () {}); });
});
