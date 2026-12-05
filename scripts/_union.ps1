param($p) $t=[IO.File]::ReadAllText($p); $t=[regex]::Replace($t,'(?ms)^<<<<<<< [^\n]*\n(.*?)^=======\r?\n(.*?)^>>>>>>> [^\n]*\n','$1$2'); [IO.File]::WriteAllText($p,$t)
